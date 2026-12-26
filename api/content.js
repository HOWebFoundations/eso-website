// GET /api/content, public, returns the CMS content overrides saved from the admin.
import { endpoint, getContent } from './_content.js';

export default endpoint(getContent);
