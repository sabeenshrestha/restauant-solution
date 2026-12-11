// This public change signal contains no account or authentication data.
export const staffRevisionCookie = 'restaurant_staff_revision';

export function currentStaffRevision(cookieHeader: string) {
  const prefix = `${staffRevisionCookie}=`;
  const cookie = cookieHeader.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
  return cookie?.slice(prefix.length) ?? null;
}
