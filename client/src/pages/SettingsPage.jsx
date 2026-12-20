import { useEffect, useMemo, useState } from 'react';
import Field from '../components/Field.jsx';
import { CacheStatusPill, SaveIndicator, SourceBadge, formatSeconds } from '../components/CacheIndicators.jsx';
import { ErrorState, ListSkeleton } from '../components/States.jsx';
import { ApiError, api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useCacheStatus, useSettings } from '../lib/useSettings.js';
import { useToast } from '../lib/toast.jsx';
import { changedSettings, settingsFormErrors, settingsToForm, toSettingsPayload } from '../lib/validation.js';

const timeZones = (current) => {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set(['UTC', current, ...all].filter(Boolean))];
};

function Section({ title, description, children }) {
  return (
    <section className="rounded-xl border border-line bg-white p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink/60">{description}</p>}
      <div className="mt-5 grid gap-5 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const { session } = useAuth();
  const { settings, version, meta, source, snapshotAt, error, loading, load, save } = useSettings(session.tenant.id);
  const { status: cache, refresh: refreshCache } = useCacheStatus();

  const [form, setForm] = useState(null);
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [phase, setPhase] = useState('idle');                 // idle | saving | saved | error | conflict
  const [lastSave, setLastSave] = useState(null);             // { at, cache }
  const [saveMessage, setSaveMessage] = useState('');
  const [purging, setPurging] = useState(false);

  const offlineCopy = source === 'browser';
  const readOnly = offlineCopy || phase === 'saving';

  // Fill the form the first time data arrives; later server copies only re-fill it when the form has no edits.
  const payload = useMemo(() => (form ? toSettingsPayload(form) : null), [form]);
  const errors = useMemo(() => (form ? settingsFormErrors(form) : {}), [form]);
  const changes = useMemo(() => (settings && payload ? changedSettings(payload, settings) : {}), [payload, settings]);
  const dirty = Boolean(form && settings && (Object.keys(changes).length > 0 || !payload));
  const valid = Boolean(payload);

  useEffect(() => { if (settings && !form) setForm(settingsToForm(settings)); }, [settings, form]);

  // Don't let a stray refresh or tab close throw away typing.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (name, value) => {
    setForm((f) => ({ ...f, [name]: value }));
    setServerErrors((e) => ({ ...e, [name]: undefined }));
    if (phase !== 'saving') setPhase('idle');
  };
  const bind = (name) => ({
    name, value: form[name],
    disabled: readOnly,
    onChange: (e) => set(name, e.target.value),
    onBlur: () => setTouched((t) => ({ ...t, [name]: true })),
    error: serverErrors[name] || (touched[name] ? errors[name] : '') || '',
  });

  async function onSave(e) {
    e?.preventDefault();
    setTouched(Object.fromEntries(Object.keys(form).map((k) => [k, true])));
    if (!payload || !dirty || readOnly) return;
    setPhase('saving'); setSaveMessage('');
    try {
      const res = await save(changes);
      setForm(settingsToForm(res.settings));
      setLastSave({ at: new Date(), cache: res.meta?.cache });
      setPhase('saved');
      refreshCache();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EDIT_CONFLICT') {
        // Someone else saved first. Pull their version in but KEEP what the user typed, so they can review and save again.
        const latest = await load({ silent: true });
        if (latest) {
          // Rebase: fields I edited keep MY value; every other field takes THEIR newer value (otherwise saving again
          // would quietly revert what the other admin just changed).
          const theirs = settingsToForm(latest.settings);
          setForm((f) => Object.fromEntries(Object.keys(f).map((k) => [k, k in changes ? f[k] : theirs[k]])));
        }
        setPhase('conflict');
        setSaveMessage(err.message);
      } else if (err instanceof ApiError && err.status === 422) {
        setServerErrors(err.fields ?? {});
        setPhase('error'); setSaveMessage('Some values were rejected. Check the highlighted fields.');
      } else {
        setPhase('error'); setSaveMessage(err instanceof ApiError && err.status === 0 ? 'Can’t reach the server. Your changes are still here.' : '');
        toast.fromError(err, onSave);
      }
    }
  }

  const discard = () => { setForm(settingsToForm(settings)); setServerErrors({}); setTouched({}); setPhase('idle'); };

  async function purge() {
    setPurging(true);
    try {
      await api.purgeSettingsCache();
      await load({ silent: true });
      await refreshCache();
      toast.success('Reloaded from the database', 'The cached copy was cleared and rebuilt.');
    } catch (err) { toast.fromError(err, purge); } finally { setPurging(false); }
  }

  if (error && !settings) return <div className="mx-auto max-w-3xl"><ErrorState error={error} onRetry={load} /></div>;
  if (loading && !settings) return <div className="mx-auto max-w-3xl"><ListSkeleton rows={3} /></div>;
  if (!form) return null;

  const cacheDown = cache.redis === 'down' || meta?.cache === 'bypass';
  const entry = cache.entryCached ? `Cached · expires in ${formatSeconds(cache.expiresInSeconds)}` : cache.entryCached === false ? 'Not cached right now' : '—';

  return (
    <form onSubmit={onSave} noValidate className="mx-auto max-w-3xl pb-24">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-ink/60">Booking rules and branding for {session.tenant.name}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge source={source} meta={meta} snapshotAt={snapshotAt} />
          <CacheStatusPill status={cache.redis} />
        </div>
      </div>

      {offlineCopy && (
        <div role="alert" className="mb-5 rounded-xl border border-signal/60 bg-signal/15 p-4 text-sm">
          <p className="font-semibold">Can’t reach the server — showing the last copy saved in this browser</p>
          <p className="mt-1 text-ink/70">Editing is paused so you can’t overwrite newer changes by accident. It resumes automatically when the connection returns.</p>
          <button type="button" onClick={() => load()} className="link mt-2 text-sm">Try again now</button>
        </div>
      )}
      {!offlineCopy && cacheDown && (
        <div role="status" className="mb-5 rounded-xl border border-signal/60 bg-signal/15 p-4 text-sm">
          <p className="font-semibold">The cache is offline, so settings are loading straight from the database</p>
          <p className="mt-1 text-ink/70">Everything still works and nothing you save is lost; pages may be a little slower. This clears by itself when the cache is back.</p>
        </div>
      )}
      {phase === 'conflict' && (
        <div role="alert" className="mb-5 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm">
          <p className="font-semibold text-danger">Someone else saved first</p>
          <p className="mt-1 text-ink/70">We loaded their version. Your edits are still in the form, on top of their changes. Review, then press Save again.</p>
        </div>
      )}

      <div className="space-y-5">
        <Section title="Bookings" description="Defaults and limits for new bookings.">
          <Field label="Default duration" type="number" inputMode="numeric" suffix={<span className="flex items-center rounded-r-lg border border-line bg-mist px-3 text-sm text-ink/60">min</span>} {...bind('defaultDurationMinutes')} />
          <Field label="Buffer between bookings" type="number" inputMode="numeric" suffix={<span className="flex items-center rounded-r-lg border border-line bg-mist px-3 text-sm text-ink/60">min</span>} {...bind('bufferMinutes')} />
          <Field label="Minimum notice" type="number" inputMode="numeric" suffix={<span className="flex items-center rounded-r-lg border border-line bg-mist px-3 text-sm text-ink/60">hours</span>} {...bind('minNoticeHours')} />
          <Field label="Book up to" type="number" inputMode="numeric" suffix={<span className="flex items-center rounded-r-lg border border-line bg-mist px-3 text-sm text-ink/60">days</span>} {...bind('maxAdvanceDays')} />
          <label className="flex items-start gap-3 sm:col-span-2">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[#1B6573]" checked={form.allowOnlineBooking} disabled={readOnly}
              onChange={(e) => set('allowOnlineBooking', e.target.checked)} />
            <span><span className="block text-sm font-medium">Accept online bookings</span>
              <span className="block text-sm text-ink/60">Turn off to pause new online bookings without deleting anything.</span></span>
          </label>
        </Section>

        <Section title="Hours and time zone">
          <Field label="Opens" type="time" {...bind('businessHoursStart')} />
          <Field label="Closes" type="time" {...bind('businessHoursEnd')} />
          <div className="sm:col-span-2">
            <Field label="Time zone" as="select" {...bind('timezone')}>
              {timeZones(form.timezone).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
            </Field>
          </div>
        </Section>

        <Section title="Branding and messages">
          <div>
            <label htmlFor="brand-hex" className="mb-1.5 block text-sm font-medium">Brand colour</label>
            <div className="flex items-stretch gap-2">
              <input type="color" aria-label="Pick brand colour" disabled={readOnly}
                value={/^#[0-9a-fA-F]{6}$/.test(form.brandColor) ? form.brandColor : '#0E3B43'}
                onChange={(e) => set('brandColor', e.target.value.toUpperCase())}
                className="h-[46px] w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-white p-1 disabled:cursor-not-allowed disabled:opacity-60" />
              <input id="brand-hex" className="input" value={form.brandColor} disabled={readOnly} maxLength={7}
                aria-invalid={Boolean(serverErrors.brandColor || (touched.brandColor && errors.brandColor))}
                onChange={(e) => set('brandColor', e.target.value)} onBlur={() => setTouched((t) => ({ ...t, brandColor: true }))} />
            </div>
            {(serverErrors.brandColor || (touched.brandColor && errors.brandColor)) && (
              <p role="alert" className="mt-1.5 text-sm text-danger">{serverErrors.brandColor || errors.brandColor}</p>
            )}
          </div>
          <div className="sm:col-span-2">
            <Field label="Booking confirmation message" as="textarea" rows={3} hint={`${form.confirmationMessage.length}/500 · shown to clients after they book`} {...bind('confirmationMessage')} />
          </div>
        </Section>

        <section className="rounded-xl border border-line bg-white p-5 sm:p-6" aria-labelledby="cache-heading">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="cache-heading" className="text-lg font-semibold">Cache</h2>
              <p className="mt-1 max-w-xl text-sm text-ink/60">
                Your settings are kept in Redis so every page loads them instantly. Saving clears the cached copy right away,
                and it also expires on its own{cache.ttlSeconds ? ` after ${formatSeconds(cache.ttlSeconds)}` : ''}.
              </p>
            </div>
            <button type="button" onClick={purge} disabled={purging || cache.redis !== 'up' || offlineCopy}
              title={cache.redis !== 'up' ? 'The cache is not available right now' : undefined}
              className="rounded-lg border border-line px-3.5 py-2 text-sm font-semibold hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50">
              {purging ? 'Reloading…' : 'Refresh from database'}
            </button>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-ink/60">Your settings</dt><dd className="font-medium" data-testid="entry-state">{entry}</dd></div>
            <div><dt className="text-ink/60">Version</dt><dd className="font-medium">{version}</dd></div>
            <div><dt className="text-ink/60">Cache activity</dt>
              <dd className="font-medium">{cache.stats ? `${cache.stats.hits} hits · ${cache.stats.misses} misses · ${cache.stats.fallbacks} fallbacks` : '—'}</dd></div>
          </dl>
        </section>
      </div>

      {/* Sticky save bar: always shows what state the form is in. */}
      <div className="fixed inset-x-0 bottom-[57px] z-10 border-t border-line bg-white/95 px-4 py-3 backdrop-blur sm:px-8 lg:bottom-0 lg:left-[264px]">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <SaveIndicator phase={phase} dirty={dirty} valid={valid} savedAt={lastSave?.at} cacheOutcome={lastSave?.cache} message={saveMessage} />
          <div className="flex items-center gap-2">
            <button type="button" onClick={discard} disabled={!dirty || readOnly}
              className="rounded-lg px-3.5 py-2 text-sm font-semibold text-ink/70 hover:bg-mist disabled:opacity-40">Discard</button>
            <button type="submit" disabled={!dirty || readOnly} className="btn !w-auto !py-2">{phase === 'saving' ? 'Saving…' : 'Save changes'}</button>
          </div>
        </div>
      </div>
    </form>
  );
}
