import { useEffect, useMemo, useState } from 'react';
import Alert from '../components/Alert.jsx';
import CachePanel from '../components/CachePanel.jsx';
import Field from '../components/Field.jsx';
import SaveIndicator from '../components/SaveIndicator.jsx';
import { ErrorState, ListSkeleton } from '../components/States.jsx';
import { api, ApiError } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { fromServerFields, settingsFormSchema, timezoneOptions, toForm, toPatch } from '../lib/settingsSchema.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { useToast } from '../lib/toast.jsx';
import { useForm } from '../lib/useForm.js';

export default function SettingsPage() {
  const ctx = useSettings();
  if (!ctx.settings && ctx.loading) return <div className="mx-auto max-w-5xl"><ListSkeleton rows={4} /></div>;
  if (!ctx.settings) return <div className="mx-auto max-w-5xl"><ErrorState error={ctx.error} onRetry={ctx.reload} /></div>;
  return <SettingsEditor />;
}

function Section({ title, description, children }) {
  return (
    <section className="rounded-xl border border-line bg-white p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink/60">{description}</p>}
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

function SettingsEditor() {
  const ctx = useSettings();
  const toast = useToast();
  const { refresh: refreshSession } = useAuth();
  const [baseline, setBaseline] = useState(ctx.settings);                    // the server version my form started from
  const form = useForm(settingsFormSchema, toForm(ctx.settings));
  const [save, setSave] = useState({ state: 'idle', cacheResult: null });
  const [formError, setFormError] = useState('');
  const [purging, setPurging] = useState(false);

  const dirty = useMemo(() => JSON.stringify(form.values) !== JSON.stringify(toForm(baseline)), [form.values, baseline]);
  const zones = useMemo(() => timezoneOptions(baseline.general.timezone), [baseline.general.timezone]);
  const changedElsewhere = ctx.settings.version !== baseline.version;

  // Someone else (or another tab) saved: follow along silently if I have no edits, otherwise warn instead of overwriting them.
  useEffect(() => {
    if (changedElsewhere && !dirty && save.state !== 'saving') {
      setBaseline(ctx.settings);
      form.reset(toForm(ctx.settings));
      toast.info('Settings updated', `${ctx.settings.updatedBy ?? 'A teammate'} changed them.`);
    }
  }, [changedElsewhere, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Saved" is a moment, not a state: it settles back to the calm "All changes saved" after a few seconds.
  useEffect(() => {
    if (save.state !== 'saved') return undefined;
    const t = setTimeout(() => setSave((s) => (s.state === 'saved' ? { ...s, state: 'idle' } : s)), 5000);
    return () => clearTimeout(t);
  }, [save.state]);

  useEffect(() => {                                                          // never lose edits to an accidental tab close
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const submit = form.handleSubmit(async (data) => {
    setSave((s) => ({ ...s, state: 'saving' }));
    setFormError('');
    try {
      const res = await api.updateSettings(toPatch(data, baseline.version));
      setBaseline(res.settings);
      form.reset(toForm(res.settings));
      ctx.apply(res.settings, { source: res.cache.refreshed ? 'cache' : 'database-fallback', hit: res.cache.refreshed, cachedAt: null, ttlSeconds: null });
      setSave({ state: 'saved', cacheResult: res.cache });
      refreshSession();                                                      // the sidebar shows the (possibly new) organization name
    } catch (e) {
      if (!(e instanceof ApiError)) { setSave((s) => ({ ...s, state: 'idle' })); return; }
      if (e.code === 'EDIT_CONFLICT') { setSave((s) => ({ ...s, state: 'conflict' })); setFormError(e.message); return; }
      form.setServerErrors(fromServerFields(e.fields));
      setFormError(e.isTransient ? '' : e.message);
      setSave((s) => ({ ...s, state: 'error' }));
      if (e.isTransient) toast.fromError(e, () => submit({ preventDefault() {} }));
    }
  });

  const loadLatest = async () => {
    const res = await ctx.reload();
    if (!res) return;
    setBaseline(res.settings);
    form.reset(toForm(res.settings));
    setFormError('');
    setSave({ state: 'idle', cacheResult: null });
  };

  const discard = () => { form.reset(toForm(baseline)); setSave({ state: 'idle', cacheResult: null }); setFormError(''); };

  const purge = async () => {
    setPurging(true);
    try {
      await api.purgeCache();
      await ctx.reload();                                                    // this read is a MISS and refills the cache
      toast.success('Cache cleared', 'The next read came from the database and refilled the cache.');
    } catch (e) { toast.fromError(e); } finally { setPurging(false); }
  };

  const degraded = ctx.cache?.source === 'database-fallback';
  const saving = save.state === 'saving';

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-[15px] text-ink/70">Rules for your organization. Changes apply to everyone straight away.</p>
        </div>
        <SaveIndicator state={save.state} dirty={dirty} cacheResult={save.cacheResult} updatedAt={baseline.updatedAt} updatedBy={baseline.updatedBy} />
      </div>

      {degraded && (
        <div role="status" data-testid="degraded-banner" className="mb-5 rounded-xl border border-signal/50 bg-signal/15 p-4 text-sm">
          <p className="font-semibold">The cache is offline</p>
          <p className="mt-1 text-ink/70">Settings are being read straight from the database, so everything still works, just without the speed-up. Anything you save is applied immediately, and the cache catches up when it returns.</p>
        </div>
      )}
      {ctx.stale && (
        <div role="status" data-testid="stale-banner" className="mb-5 rounded-xl border border-line bg-white p-4 text-sm">
          <p className="font-semibold">Showing your last saved copy</p>
          <p className="mt-1 text-ink/70">We can’t reach the server right now, so these are the settings from your last visit. They refresh automatically when the connection returns.</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <form onSubmit={submit} noValidate className="space-y-6">
          <Alert>{formError}</Alert>
          {save.state === 'conflict' && (
            <button type="button" onClick={loadLatest} className="btn !w-auto">Load the latest settings</button>
          )}

          <Section title="General" description="How your organization appears and which time zone it works in.">
            <Field label="Organization name" autoComplete="organization" {...form.bind('name')} />
            <Field label="Time zone" as="select" {...form.bind('timezone')}>
              {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </Field>
          </Section>

          <Section title="Booking rules" description="Applied whenever a booking is created or rescheduled, and used as the defaults in the new-booking form.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Default booking length (minutes)" inputMode="numeric" hint="5 to 480" {...form.bind('defaultDurationMinutes')} />
              <Field label="Minimum notice (hours)" inputMode="numeric" hint="0 means bookings can start any time" {...form.bind('minNoticeHours')} />
            </div>
            <Field label="How far ahead people can book (days)" inputMode="numeric" hint="1 to 730" {...form.bind('maxDaysAhead')} />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Opens" type="time" {...form.bind('hoursStart')} />
              <Field label="Closes" type="time" {...form.bind('hoursEnd')} />
            </div>
          </Section>

          {(dirty || saving || save.state === 'error' || save.state === 'conflict') && (
            <div className="sticky bottom-20 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white p-3 shadow-lg lg:bottom-4">
              <span className="text-sm text-ink/70">{saving ? 'Saving…' : dirty ? 'You have unsaved changes' : ''}</span>
              <div className="flex gap-3">
                <button type="button" onClick={discard} disabled={saving} className="rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold hover:bg-mist disabled:opacity-50">Discard</button>
                <button className="btn !w-auto" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button>
              </div>
            </div>
          )}
        </form>

        <CachePanel lastRead={ctx.cache} lastWrite={save.cacheResult} refreshKey={`${baseline.version}:${save.state}`} onPurge={purge} purging={purging} />
      </div>
    </div>
  );
}
