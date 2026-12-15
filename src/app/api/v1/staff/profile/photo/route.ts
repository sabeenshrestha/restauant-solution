import { staffProfileRequest } from '../../../../../../server/staff-profile-api';

export async function GET(req: Request) { return staffProfileRequest(req, true); }
