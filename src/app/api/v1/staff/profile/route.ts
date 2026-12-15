import { staffProfileRequest } from '../../../../../server/staff-profile-api';

export async function PATCH(req: Request) { return staffProfileRequest(req); }
