// GET /api/articles, public, read-only list of admin-published insight articles.
import { endpoint, getArticles } from './_content.js';

export default endpoint(getArticles);
