// GET /api/decrees, public, read-only list of published decrees (from Supabase Storage).
import { endpoint, getDecrees } from './_content.js';

export default endpoint(getDecrees);
