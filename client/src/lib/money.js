export const money = (cents, currency = 'usd') =>
  new Intl.NumberFormat(undefined, {
    style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
