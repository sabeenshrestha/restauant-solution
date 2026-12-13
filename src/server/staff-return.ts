// Only feedback notification destinations may survive hosted staff sign-in.
const feedbackPath = /^\/staff\/venues\/([A-Za-z0-9._~-]{1,128})\/management\/feedback\?reference=FB-[A-F0-9]{24}$/;
export const staffReturnHeader = 'x-restaurant-feedback-return';

export function feedbackReturn(value: unknown) {
  const match = typeof value === 'string' ? feedbackPath.exec(value) : null;
  return match && match[0] === value && match[1] !== '.' && match[1] !== '..' ? { path: match[0], venue: match[1] } : null;
}

export function staffSignInPath(state = '', returnTo = '') {
  const query = new URLSearchParams();
  if (state) query.set('state', state);
  const target = feedbackReturn(returnTo);
  if (target) query.set('returnTo', target.path);
  return query.size ? `/staff?${query}` : '/staff';
}

export function staffVenueLanding(returnTo: unknown) {
  const target = feedbackReturn(returnTo);
  return target ? `/staff/venues?${new URLSearchParams({ returnTo: target.path })}` : '/staff/venues';
}
