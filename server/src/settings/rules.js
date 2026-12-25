/** Booking-window rules from the tenant's settings. Returns an error message, or null when the start time is allowed. */
export function checkBookingWindow(settings, startsAt, now = new Date()) {
  const { minNoticeHours, maxDaysAhead } = settings.booking;
  const start = new Date(startsAt);
  if (minNoticeHours > 0 && start < new Date(now.getTime() + minNoticeHours * 3_600_000)) {
    return `Bookings need at least ${minNoticeHours} hour${minNoticeHours === 1 ? '' : 's'} notice`;
  }
  if (start > new Date(now.getTime() + maxDaysAhead * 86_400_000)) {
    return `Bookings can be made at most ${maxDaysAhead} day${maxDaysAhead === 1 ? '' : 's'} ahead`;
  }
  return null;
}
