export const STYLES = {
  confirmed: 'bg-harbor/10 text-harbor',
  pending: 'bg-signal/25 text-[#7A5200]',
  cancelled: 'bg-ink/10 text-ink/60',
};
export default function StatusPill({ status }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STYLES[status]}`}>
      {status}
    </span>
  );
}

export const DOT = { confirmed: 'bg-harbor-500', pending: 'bg-signal', cancelled: 'bg-ink/25' };
