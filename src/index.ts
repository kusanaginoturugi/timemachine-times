import { collectionPage, page } from './page';

interface Env { DB: D1Database; ARCHIVE: R2Bucket; INTERNAL_API_TOKEN: string }
type Json = Record<string, unknown>;
const categories = new Set(['top','politics','economy','society','local','sports','culture','life','weather','obituary']);
const id = () => crypto.randomUUID();
const iso = () => new Date().toISOString();

function json(data: unknown, status = 200) { return Response.json(data, { status }); }
function bad(message: string, status = 400) { return json({ error: message }, status); }
function pageResponse(initialDate: string|null = null, initialPlace: string|null = null) { return new Response(page.replace('__INITIAL_DATE__', JSON.stringify(initialDate)).replace('__INITIAL_PLACE__', JSON.stringify(initialPlace)), { headers: { 'content-type': 'text/html;charset=utf-8' } }); }
function collectionPageResponse(collection: 'editions'|'edition-requests') { return new Response(collectionPage.replace('__COLLECTION__', JSON.stringify(collection)), { headers: { 'content-type': 'text/html;charset=utf-8' } }); }
async function body(request: Request): Promise<Json> { return await request.json() as Json; }
function authorized(request: Request, env: Env) { return Boolean(env.INTERNAL_API_TOKEN) && request.headers.get('authorization') === `Bearer ${env.INTERNAL_API_TOKEN}`; }
function string(v: unknown, name: string) { if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} は必須です`); return v.trim(); }
function decodeXml(value: string) { return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim(); }
function tag(xml: string, name: string) { return decodeXml(xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] ?? ''); }
function attribute(xml: string, name: string) { return decodeXml(xml.match(new RegExp(`${name}=["']([^"']+)["']`, 'i'))?.[1] ?? ''); }
type FeedEntry = { externalId: string; title: string; url: string; publishedAt: string; summary: string };
function parseFeed(xml: string): FeedEntry[] {
  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map(m => m[2]);
  return blocks.map(block => {
    const atomLink = block.match(/<link\s+[^>]*href=["']([^"']+)["'][^>]*\/?>(?:<\/link>)?/i)?.[1] ?? '';
    const url = tag(block,'link') || atomLink;
    const publishedAt = tag(block,'pubDate') || tag(block,'published') || tag(block,'updated');
    const summary = tag(block,'description') || tag(block,'summary') || tag(block,'content');
    return { externalId: tag(block,'guid') || tag(block,'id') || url || tag(block,'title'), title: tag(block,'title'), url, publishedAt, summary: summary.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim() };
  }).filter(entry => entry.title && entry.url && entry.externalId);
}
function textFromHtml(value: string) { return decodeXml(value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')); }
function jmaDailySummary(html: string, date: string) {
  const targetDay = String(Number(date.slice(-2)));
  const row = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => m[1]).find(value => new RegExp(`hourly_s1\\.php[^>]*[?&]day=${targetDay}(?:[&"'])`).test(value));
  if (!row) return '対象日の行を観測表から抽出できませんでした。原表を確認してください。';
  const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => textFromHtml(m[1]));
  if (cells.length < 21) return `対象日 ${date} の観測行を抽出しました。原表を確認してください。`;
  return `${date}の東京の観測: 日平均気温 ${cells[6]}℃、最高気温 ${cells[7]}℃、最低気温 ${cells[8]}℃、日照時間 ${cells[16]}時間、昼の天気概況 ${cells[19]}、夜の天気概況 ${cells[20]}。`;
}
type JmaEarthquakeRecord = { time:string; latitude:number; longitude:number; magnitude:number|null; maximumIntensity:string; region:string; raw:string };
function zipDeflatePayload(zip: ArrayBuffer) {
  const view = new DataView(zip);
  if (view.byteLength < 30 || view.getUint32(0, true) !== 0x04034b50) throw new Error('気象庁の地震カタログZIP形式を読み取れません');
  const flags = view.getUint16(6, true), method = view.getUint16(8, true);
  if ((flags & 0x08) !== 0 || method !== 8) throw new Error('気象庁の地震カタログZIP圧縮形式に対応していません');
  const compressedSize = view.getUint32(18, true), nameLength = view.getUint16(26, true), extraLength = view.getUint16(28, true);
  const start = 30 + nameLength + extraLength;
  if (start + compressedSize > view.byteLength) throw new Error('気象庁の地震カタログZIPが不完全です');
  return new Uint8Array(zip, start, compressedSize);
}
async function unzipJmaEarthquakeCatalog(zip: ArrayBuffer) {
  const stream = new Response(zipDeflatePayload(zip)).body;
  if (!stream) throw new Error('気象庁の地震カタログを展開できません');
  return await new Response(stream.pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
function parseJmaEarthquakeCatalog(text: string, date: string): JmaEarthquakeRecord[] {
  const compactDate = date.replaceAll('-', '');
  // 年別ファイルは96文字の固定長レコード。配布ファイルには改行が入る版と入らない版がある。
  const records = text.includes('\n') ? text.split(/\r?\n/) : Array.from({ length: Math.floor(text.length / 96) }, (_, index) => text.slice(index * 96, (index + 1) * 96));
  return records.filter(raw => raw[0] === 'J' && raw.slice(1, 9) === compactDate).map(raw => {
    const latitude = Number(raw.slice(21, 24).trim()) + Number(raw.slice(24, 28).trim() || 0) / 60;
    const longitude = Number(raw.slice(32, 36).trim()) + Number(raw.slice(36, 40).trim() || 0) / 60;
    const magnitudeText = raw.slice(52, 54).trim();
    return { time: raw.slice(9, 15), latitude, longitude, magnitude: /^\d{1,2}$/.test(magnitudeText) ? Number(magnitudeText) / 10 : null, maximumIntensity: raw.slice(61, 62).trim(), region: raw.slice(68, 92).trim(), raw };
  }).filter(record => Number.isFinite(record.latitude) && Number.isFinite(record.longitude) && record.region);
}
function jmaEarthquakeSummary(date: string, records: JmaEarthquakeRecord[]) {
  const list = records.map(record => `${record.time.slice(0, 2)}:${record.time.slice(2, 4)} ${record.region} M${record.magnitude?.toFixed(1) ?? '不明'}${record.maximumIntensity ? ` 最大震度${record.maximumIntensity}` : ''}`).join(' / ');
  return `${date}の首都圏周辺の地震カタログ該当 ${records.length}件: ${list}。値は気象庁の確定カタログに基づく。`;
}

async function edition(request: Request, env: Env) {
  const url = new URL(request.url), date = url.searchParams.get('date'), placeId = url.searchParams.get('place');
  if (!date || !placeId) return bad('date と place は必須です');
  const place = await env.DB.prepare('SELECT id, name FROM places WHERE id = ?').bind(placeId).first();
  const ed = await env.DB.prepare('SELECT id, weather_json FROM editions WHERE issue_date = ? AND place_id = ? ORDER BY id LIMIT 1').bind(date, placeId).first<{id:string; weather_json:string|null}>();
  if (!ed) return json({ place, articles: [] });
  const rows = await env.DB.prepare(`SELECT a.id, a.section, a.headline, a.deck, a.body, a.importance FROM articles a WHERE a.edition_id = ? AND a.review_status != 'rejected' ORDER BY a.importance DESC`).bind(ed.id).all<{id:string;section:string;headline:string;deck:string;body:string;importance:number}>();
  const articles = await Promise.all(rows.results.map(async article => {
    const sourceRows = await env.DB.prepare(`SELECT s.name, si.canonical_url AS url FROM article_sources aps JOIN source_items si ON si.id = aps.source_item_id JOIN sources s ON s.id = si.source_id WHERE aps.article_id = ? ORDER BY aps.display_order`).bind(article.id).all<{name:string;url:string}>();
    return { ...article, sources: sourceRows.results };
  }));
  return json({ place, weather: ed.weather_json ? JSON.parse(ed.weather_json) : null, articles });
}

function validIssueDate(value: unknown) {
  const date = string(value, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new Error('date は YYYY-MM-DD 形式です');
  if (date > iso().slice(0, 10)) throw new Error('未来の日付は依頼できません');
  return date;
}

type EditionProgress = { state: 'ready'|'collecting'|'generating'|'queued'|'failed'|'missing'; message: string; edition_id?: string; article_count: number; job_count: number };
async function editionProgress(env: Env, date: string, placeId: string): Promise<EditionProgress> {
  const edition = await env.DB.prepare('SELECT id FROM editions WHERE issue_date=? AND place_id=? ORDER BY id LIMIT 1').bind(date, placeId).first<{id:string}>();
  if (!edition) return { state: 'missing', message: 'この条件の紙面はまだ依頼されていません。', article_count: 0, job_count: 0 };
  const articles = await env.DB.prepare("SELECT COUNT(*) AS count FROM articles WHERE edition_id=? AND review_status != 'rejected'").bind(edition.id).first<{count:number}>();
  const jobs = await env.DB.prepare("SELECT COUNT(*) AS count FROM generation_jobs j JOIN events e ON e.id=j.event_id WHERE e.occurred_on=? AND e.location_id=? AND j.status IN ('pending','processing')").bind(date, placeId).first<{count:number}>();
  if ((articles?.count ?? 0) > 0 && (jobs?.count ?? 0) === 0) return { state: 'ready', message: '紙面ができあがりました。', edition_id: edition.id, article_count: articles?.count ?? 0, job_count: 0 };
  if ((jobs?.count ?? 0) > 0) return { state: 'generating', message: '根拠を確認し、ローカルLLMの要約待ちです。', edition_id: edition.id, article_count: articles?.count ?? 0, job_count: jobs?.count ?? 0 };
  const request = await env.DB.prepare('SELECT status,error FROM edition_requests WHERE issue_date=? AND place_id=?').bind(date, placeId).first<{status:string;error:string|null}>();
  if (request?.status === 'failed') return { state: 'failed', message: request.error || '公開記録の収集に失敗しました。', edition_id: edition.id, article_count: articles?.count ?? 0, job_count: 0 };
  if (request?.status === 'generating') return { state: 'generating', message: '公開記録を収集しました。ローカルLLMの要約待ちです。', edition_id: edition.id, article_count: articles?.count ?? 0, job_count: 0 };
  return { state: request?.status === 'collecting' ? 'collecting' : 'queued', message: '依頼を受け付けました。公開記録の収集・確認を待っています。', edition_id: edition.id, article_count: articles?.count ?? 0, job_count: 0 };
}
async function editionRequestStatus(request: Request, env: Env) {
  const url = new URL(request.url), date = validIssueDate(url.searchParams.get('date')), placeId = string(url.searchParams.get('place'), 'place');
  const place = await env.DB.prepare('SELECT id,name FROM places WHERE id=?').bind(placeId).first<{id:string;name:string}>();
  if (!place) return bad('place が見つかりません', 404);
  return json({ place, date, ...(await editionProgress(env, date, placeId)) });
}
async function createEditionRequest(request: Request, env: Env) {
  const b = await body(request), date = validIssueDate(b.date), placeId = string(b.place_id, 'place_id');
  const place = await env.DB.prepare('SELECT id,name FROM places WHERE id=?').bind(placeId).first<{id:string;name:string}>();
  if (!place) return bad('place_id が見つかりません', 404);
  const existing = await editionProgress(env, date, placeId);
  if (existing.state !== 'missing') return json({ accepted: false, duplicate: true, place, date, ...existing });
  const editionId = id(), requestId = id();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO editions (id,issue_date,place_id,edition_name,status) VALUES (?,?,?,?, 'draft')").bind(editionId, date, placeId, '朝刊'),
    env.DB.prepare('INSERT INTO edition_requests (id,issue_date,place_id,edition_id,status) VALUES (?,?,?,?,?)').bind(requestId, date, placeId, editionId, 'queued')
  ]);
  return json({ accepted: true, request_id: requestId, place, date, state: 'queued', message: '依頼を受け付けました。公開記録の収集・確認を待っています。', edition_id: editionId, article_count: 0, job_count: 0 }, 202);
}

function apiProblem(title: string, status: number, detail: string) {
  return json({ type: `https://api.timemachine-times.example/problems/${title}`, title, status, detail }, status);
}
function v1State(progress: EditionProgress) {
  if (progress.state === 'ready') return { state: 'completed', stage: 'published' };
  if (progress.state === 'generating') return { state: 'processing', stage: 'waiting_for_llm' };
  if (progress.state === 'collecting') return { state: 'processing', stage: 'collecting' };
  if (progress.state === 'failed') return { state: 'failed', stage: 'collection_failed' };
  return { state: 'queued', stage: 'waiting_for_sources' };
}
function rfc3339(value: string|null|undefined) {
  if (!value) return null;
  const normalized = value.replace(' ', 'T');
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
}
async function v1Places(env: Env) {
  const places = await env.DB.prepare('SELECT id,name,kind,timezone FROM places ORDER BY name').all<{id:string;name:string;kind:string;timezone:string}>();
  return json({ data: places.results, next_cursor: null });
}
async function v1EditionList(request: Request, env: Env) {
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get('limit') ?? 20) || 20, 1), 100);
  const editions = await env.DB.prepare("SELECT e.id,e.issue_date,e.edition_name,p.id AS place_id,p.name AS place_name,COUNT(a.id) AS article_count FROM editions e JOIN places p ON p.id=e.place_id JOIN articles a ON a.edition_id=e.id AND a.review_status != 'rejected' GROUP BY e.id HAVING COUNT(a.id)>0 ORDER BY e.issue_date DESC,e.id DESC LIMIT ?").bind(limit).all<{id:string;issue_date:string;edition_name:string;place_id:string;place_name:string;article_count:number}>();
  return json({ data: editions.results.map(row => ({ id: row.id, issue_date: row.issue_date, edition_name: row.edition_name, place: { id: row.place_id, name: row.place_name }, status: 'published', article_count: row.article_count })), next_cursor: null });
}
async function v1Edition(request: Request, env: Env) {
  const url = new URL(request.url), date = url.searchParams.get('date'), place = url.searchParams.get('place');
  if (!date || !place) return apiProblem('invalid-request', 400, 'date と place は必須です。');
  const response = await edition(request, env);
  if (!response.ok) return apiProblem('invalid-request', response.status, '紙面の取得条件が不正です。');
  const payload = await response.json() as { articles?: unknown[] };
  if (!payload.articles?.length) return apiProblem('edition-not-ready', 404, 'この条件の完成済み紙面はありません。');
  const editionRow = await env.DB.prepare('SELECT id,edition_name FROM editions WHERE issue_date=? AND place_id=? ORDER BY id LIMIT 1').bind(date, place).first<{id:string;edition_name:string}>();
  return json({ data: { ...payload, id: editionRow?.id, issue_date: date, edition_name: editionRow?.edition_name, status: 'published' } });
}
async function v1EditionById(request: Request, env: Env, editionId: string) {
  const edition = await env.DB.prepare('SELECT issue_date,place_id FROM editions WHERE id=?').bind(editionId).first<{issue_date:string;place_id:string}>();
  if (!edition) return apiProblem('edition-not-found', 404, '指定された紙面が見つかりません。');
  const url = new URL(request.url);
  const byDate = new Request(`https://local/api/v1/editions?date=${encodeURIComponent(edition.issue_date)}&place=${encodeURIComponent(edition.place_id)}`);
  return v1Edition(byDate, env);
}
async function v1EditionRequest(request: Request, env: Env) {
  const url = new URL(request.url), dateValue = url.searchParams.get('date'), placeId = url.searchParams.get('place');
  if (!dateValue || !placeId) return apiProblem('invalid-request', 400, 'date と place は必須です。');
  const date = validIssueDate(dateValue);
  const place = await env.DB.prepare('SELECT id,name FROM places WHERE id=?').bind(placeId).first<{id:string;name:string}>();
  if (!place) return apiProblem('place-not-found', 404, '指定された場所が見つかりません。');
  const progress = await editionProgress(env, date, placeId);
  if (progress.state === 'missing') return apiProblem('edition-request-not-found', 404, 'この条件の紙面作成依頼はありません。');
  const row = await env.DB.prepare('SELECT id,requested_at,updated_at FROM edition_requests WHERE issue_date=? AND place_id=?').bind(date, placeId).first<{id:string;requested_at:string;updated_at:string}>();
  return json({ data: { id: row?.id ?? null, issue_date: date, place, edition_id: progress.edition_id, ...v1State(progress), message: progress.message, article_count: progress.article_count, job_count: progress.job_count, created_at: rfc3339(row?.requested_at), updated_at: rfc3339(row?.updated_at) } });
}
async function v1EditionRequestList(request: Request, env: Env) {
  const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get('limit') ?? 20) || 20, 1), 100);
  const requests = await env.DB.prepare('SELECT r.id,r.issue_date,r.place_id,r.edition_id,r.requested_at,r.updated_at,p.name AS place_name FROM edition_requests r JOIN places p ON p.id=r.place_id ORDER BY r.requested_at DESC LIMIT ?').bind(limit).all<{id:string;issue_date:string;place_id:string;edition_id:string;requested_at:string;updated_at:string;place_name:string}>();
  const data = await Promise.all(requests.results.map(async row => {
    const progress = await editionProgress(env, row.issue_date, row.place_id);
    return { id: row.id, issue_date: row.issue_date, place: { id: row.place_id, name: row.place_name }, edition_id: row.edition_id, ...v1State(progress), message: progress.message, article_count: progress.article_count, job_count: progress.job_count, created_at: rfc3339(row.requested_at), updated_at: rfc3339(row.updated_at) };
  }));
  return json({ data, next_cursor: null });
}
async function createV1EditionRequest(request: Request, env: Env) {
  const input = await body(request);
  const date = validIssueDate(input.issue_date);
  const placeId = string(input.place_id, 'place_id');
  const legacyRequest = new Request('https://local/api/edition-requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, place_id: placeId, edition_name: input.edition_name }) });
  const created = await createEditionRequest(legacyRequest, env);
  if (!created.ok) return apiProblem('edition-request-rejected', created.status, '紙面作成依頼を受け付けられませんでした。');
  const statusRequest = new Request(`https://local/api/v1/edition-requests?date=${encodeURIComponent(date)}&place=${encodeURIComponent(placeId)}`);
  const status = await v1EditionRequest(statusRequest, env);
  const payload = await status.json();
  return json(payload, created.status === 202 ? 202 : 200);
}
async function v1EditionRequestById(request: Request, env: Env, requestId: string) {
  const row = await env.DB.prepare('SELECT issue_date,place_id FROM edition_requests WHERE id=?').bind(requestId).first<{issue_date:string;place_id:string}>();
  if (!row) return apiProblem('edition-request-not-found', 404, '指定された紙面作成依頼が見つかりません。');
  const byDate = new Request(`https://local/api/v1/edition-requests?date=${encodeURIComponent(row.issue_date)}&place=${encodeURIComponent(row.place_id)}`);
  return v1EditionRequest(byDate, env);
}
async function retryV1EditionRequest(env: Env, requestId: string) {
  const row = await env.DB.prepare('SELECT issue_date,place_id,status FROM edition_requests WHERE id=?').bind(requestId).first<{issue_date:string;place_id:string;status:string}>();
  if (!row) return apiProblem('edition-request-not-found', 404, '指定された紙面作成依頼が見つかりません。');
  if (row.status !== 'failed') return apiProblem('edition-request-not-retryable', 409, '失敗した紙面作成依頼だけを再作成できます。');
  await env.DB.prepare("UPDATE edition_requests SET status='queued',error=NULL,updated_at=? WHERE id=? AND status='failed'").bind(iso(), requestId).run();
  const statusRequest = new Request(`https://local/api/v1/edition-requests?date=${encodeURIComponent(row.issue_date)}&place=${encodeURIComponent(row.place_id)}`);
  return v1EditionRequest(statusRequest, env);
}
async function editionPage(env: Env, editionId: string) {
  const edition = await env.DB.prepare('SELECT issue_date,place_id FROM editions WHERE id=?').bind(editionId).first<{issue_date:string;place_id:string}>();
  return edition ? pageResponse(edition.issue_date, edition.place_id) : new Response('Not found', { status: 404 });
}
async function editionRequestPage(env: Env, requestId: string) {
  const row = await env.DB.prepare('SELECT issue_date,place_id,edition_id FROM edition_requests WHERE id=?').bind(requestId).first<{issue_date:string;place_id:string;edition_id:string}>();
  if (row && (await editionProgress(env, row.issue_date, row.place_id)).state === 'ready') return new Response(null, { status: 302, headers: { location: `/editions/${encodeURIComponent(row.edition_id)}` } });
  return row ? pageResponse(row.issue_date, row.place_id) : new Response('Not found', { status: 404 });
}

async function createSource(request: Request, env: Env) {
  const b = await body(request); const sourceId = id();
  await env.DB.prepare('INSERT INTO sources (id,name,provider,source_type,base_url,license,trust_weight) VALUES (?,?,?,?,?,?,?)')
    .bind(sourceId, string(b.name,'name'), string(b.provider,'provider'), string(b.source_type,'source_type'), string(b.base_url,'base_url'), string(b.license,'license'), Number(b.trust_weight ?? 0.5)).run();
  return json({ id: sourceId }, 201);
}
async function createSourceItem(request: Request, env: Env) {
  const b = await body(request), text = typeof b.text === 'string' ? b.text : '', itemId = id();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text || `${b.title}|${b.canonical_url}`));
  const contentHash = [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2,'0')).join('');
  const r2Key = text ? `sources/${itemId}.txt` : null;
  if (r2Key) await env.ARCHIVE.put(r2Key, text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  try {
    await env.DB.prepare('INSERT INTO source_items (id,source_id,external_id,occurred_at,published_at,title,summary,text_r2_key,canonical_url,location_id,content_hash,rights_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(itemId,string(b.source_id,'source_id'),string(b.external_id,'external_id'),b.occurred_at ?? null,b.published_at ?? null,string(b.title,'title'),b.summary ?? null,r2Key,string(b.canonical_url,'canonical_url'),b.location_id ?? null,contentHash,string(b.rights_status,'rights_status')).run();
  } catch (error) { if (r2Key) await env.ARCHIVE.delete(r2Key); throw error; }
  return json({ id: itemId, content_hash: contentHash }, 201);
}
async function createEvent(request: Request, env: Env) {
  const b = await body(request), category = string(b.category,'category'); if (!categories.has(category)) return bad('category が不正です');
  const sourceIds = Array.isArray(b.source_item_ids) ? b.source_item_ids.filter((x): x is string => typeof x === 'string') : [];
  if (!sourceIds.length) return bad('source_item_ids は1件以上必要です');
  const eventId = id(), jobId = id();
  const statements = [env.DB.prepare('INSERT INTO events (id,occurred_on,location_id,category,importance,confidence) VALUES (?,?,?,?,?,?)').bind(eventId,string(b.occurred_on,'occurred_on'),b.location_id ?? null,category,Number(b.importance ?? 50),Number(b.confidence ?? 0.5)), ...sourceIds.map(s => env.DB.prepare('INSERT INTO event_sources (event_id,source_item_id) VALUES (?,?)').bind(eventId,s)), env.DB.prepare('INSERT INTO generation_jobs (id,event_id,prompt_version) VALUES (?,?,?)').bind(jobId,eventId,String(b.prompt_version ?? 'v1'))];
  await env.DB.batch(statements); return json({ id: eventId, job_id: jobId }, 201);
}
async function createEdition(request: Request, env: Env) {
  const b = await body(request), editionId = id();
  await env.DB.prepare('INSERT INTO editions (id,issue_date,place_id,edition_name,weather_json,status) VALUES (?,?,?,?,?,?)').bind(editionId,string(b.issue_date,'issue_date'),string(b.place_id,'place_id'),String(b.edition_name ?? '朝刊'),b.weather ? JSON.stringify(b.weather) : null,String(b.status ?? 'draft')).run();
  return json({ id: editionId }, 201);
}
async function collectJmaDaily(request: Request, env: Env) {
  const b = await body(request), date = string(b.date, 'date'), placeId = string(b.place_id, 'place_id');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad('date は YYYY-MM-DD 形式です');
  const [year, month, day] = date.split('-');
  const prec = string(b.prec_no, 'prec_no'), block = string(b.block_no, 'block_no');
  if (!/^\d+$/.test(prec) || !/^\d+$/.test(block)) return bad('prec_no と block_no は数字です');
  const sourceUrl = new URL('https://www.data.jma.go.jp/stats/etrn/view/daily_s1.php');
  // 日別表は月単位で返る。指定日が属する月の観測表を保存し、要約時に対象日だけを扱う。
  sourceUrl.search = new URLSearchParams({ prec_no: prec, block_no: block, year, month, view: 'p1' }).toString();
  const response = await fetch(sourceUrl, { headers: { 'user-agent': 'TimeMachineTimes/0.1 (public-record summarizer)' } });
  if (!response.ok) return bad(`気象庁データの取得に失敗しました (${response.status})`, 502);
  const html = await response.text(), itemId = id(), r2Key = `sources/jma/${placeId}/${date}-${itemId}.html`;
  if (html.includes('ページを表示することが出来ませんでした')) return bad('気象庁が観測表ではなくエラーページを返しました', 502);
  // 日別表は月単位のHTMLなので、同じ月の別日を重複扱いにしないため日付もハッシュへ含める。
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${date}\n${html}`));
  const contentHash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2,'0')).join('');
  const exists = await env.DB.prepare('SELECT id FROM source_items WHERE source_id=? AND content_hash=?').bind('jma-observations', contentHash).first();
  if (exists) return json({ id: exists.id, duplicate: true });
  await env.ARCHIVE.put(r2Key, html, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO source_items (id,source_id,external_id,occurred_at,title,summary,text_r2_key,canonical_url,location_id,content_hash,rights_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(itemId,'jma-observations',`${placeId}:${date}:${prec}:${block}`,`${date}T00:00:00+09:00`, `気象庁の観測記録（${date}）`, jmaDailySummary(html, date),r2Key,sourceUrl.toString(),placeId,contentHash,'気象庁の利用条件を確認'),
      env.DB.prepare('INSERT INTO events (id,occurred_on,location_id,category,importance,confidence,status) VALUES (?,?,?,?,?,?,?)').bind(`weather-${itemId}`,date,placeId,'weather',15,1,'ready'),
      env.DB.prepare('INSERT INTO event_sources (event_id,source_item_id) VALUES (?,?)').bind(`weather-${itemId}`,itemId),
      env.DB.prepare('INSERT INTO generation_jobs (id,event_id,prompt_version) VALUES (?,?,?)').bind(id(),`weather-${itemId}`,'v1')
    ]);
  } catch (error) { await env.ARCHIVE.delete(r2Key); throw error; }
  return json({ id: itemId, source_url: sourceUrl.toString(), queued: true }, 201);
}
async function collectJmaEarthquakeCatalog(request: Request, env: Env) {
  const b = await body(request), date = string(b.date, 'date'), placeId = string(b.place_id, 'place_id');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad('date は YYYY-MM-DD 形式です');
  const year = Number(date.slice(0, 4)), minYear = Number(b.min_year ?? 1919), maxYear = Number(b.max_year ?? 2023);
  if (!Number.isInteger(minYear) || !Number.isInteger(maxYear) || minYear > maxYear) return bad('地震カタログの年範囲が不正です');
  if (year < minYear || year > maxYear) return json({ skipped: true, reason: `地震カタログの対象年は ${minYear}〜${maxYear} 年です` });
  const existing = await env.DB.prepare('SELECT id FROM source_items WHERE source_id=? AND external_id=?').bind('jma-earthquake-catalog', `${placeId}:${date}`).first<{id:string}>();
  if (existing) return json({ id: existing.id, duplicate: true });
  const latitudeMin = Number(b.latitude_min), latitudeMax = Number(b.latitude_max), longitudeMin = Number(b.longitude_min), longitudeMax = Number(b.longitude_max), minMagnitude = Number(b.min_magnitude ?? 3);
  if (![latitudeMin, latitudeMax, longitudeMin, longitudeMax, minMagnitude].every(Number.isFinite) || latitudeMin > latitudeMax || longitudeMin > longitudeMax || minMagnitude < 0) return bad('地震カタログの地域・規模設定が不正です');
  const sourceUrl = `https://www.data.jma.go.jp/eqev/data/bulletin/data/hypo/h${year}.zip`;
  const response = await fetch(sourceUrl, { headers: { 'user-agent': 'TimeMachineTimes/0.1 (public-record summarizer)' } });
  if (!response.ok) return bad(`気象庁地震カタログの取得に失敗しました (${response.status})`, 502);
  const zip = await response.arrayBuffer();
  const records = parseJmaEarthquakeCatalog(await unzipJmaEarthquakeCatalog(zip), date)
    .filter(record => record.latitude >= latitudeMin && record.latitude <= latitudeMax && record.longitude >= longitudeMin && record.longitude <= longitudeMax && (record.magnitude ?? -1) >= minMagnitude)
    .sort((a, b) => (b.magnitude ?? -1) - (a.magnitude ?? -1)).slice(0, 12);
  const archiveKey = `sources/jma-earthquake/${year}/${date}.zip`;
  await env.ARCHIVE.put(archiveKey, zip, { httpMetadata: { contentType: 'application/zip' } });
  if (!records.length) return json({ source_url: sourceUrl, archived: archiveKey, found: 0, queued: false });
  const itemId = id(), selectedText = records.map(record => record.raw).join('\n'), selectedKey = `sources/jma-earthquake/${placeId}/${date}-${itemId}.txt`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${date}\n${selectedText}`));
  const contentHash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  const eventId = `earthquake-${itemId}`, importance = Math.min(75, Math.round(20 + Math.max(...records.map(record => record.magnitude ?? 0)) * 12));
  await env.ARCHIVE.put(selectedKey, selectedText, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO source_items (id,source_id,external_id,occurred_at,title,summary,text_r2_key,canonical_url,location_id,content_hash,rights_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(itemId, 'jma-earthquake-catalog', `${placeId}:${date}`, `${date}T00:00:00+09:00`, `気象庁地震月報（首都圏周辺・${date}）`, jmaEarthquakeSummary(date, records), selectedKey, sourceUrl, placeId, contentHash, '気象庁の利用条件を確認'),
      env.DB.prepare('INSERT INTO events (id,occurred_on,location_id,category,importance,confidence,status) VALUES (?,?,?,?,?,?,?)').bind(eventId, date, placeId, 'society', importance, 1, 'ready'),
      env.DB.prepare('INSERT INTO event_sources (event_id,source_item_id) VALUES (?,?)').bind(eventId, itemId),
      env.DB.prepare('INSERT INTO generation_jobs (id,event_id,prompt_version) VALUES (?,?,?)').bind(id(), eventId, 'v1')
    ]);
  } catch (error) { await env.ARCHIVE.delete(selectedKey); throw error; }
  return json({ id: itemId, source_url: sourceUrl, archived: archiveKey, found: records.length, queued: true }, 201);
}
async function collectFeed(request: Request, env: Env) {
  const b = await body(request), sourceId = string(b.source_id, 'source_id'), placeId = string(b.place_id, 'place_id'), date = string(b.date, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return bad('date は YYYY-MM-DD 形式です');
  const source = await env.DB.prepare('SELECT id, name, base_url, trust_weight FROM sources WHERE id=? AND active=1').bind(sourceId).first<{id:string;name:string;base_url:string;trust_weight:number}>();
  if (!source) return bad('有効な source_id が見つかりません', 404);
  const response = await fetch(source.base_url, { headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml', 'user-agent': 'TimeMachineTimes/0.1 (public-record summarizer)' } });
  if (!response.ok) return bad(`フィード取得に失敗しました (${response.status})`, 502);
  const raw = await response.text(), entries = parseFeed(raw).filter(entry => entry.publishedAt.startsWith(date));
  const result: Array<{id:string; job_id:string}> = [];
  for (const entry of entries) {
    const itemId = id(); const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${entry.externalId}|${entry.title}|${entry.summary}`)); const contentHash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2,'0')).join('');
    const exists = await env.DB.prepare('SELECT id FROM source_items WHERE source_id=? AND content_hash=?').bind(sourceId,contentHash).first(); if (exists) continue;
    const eventId = id(), jobId = id();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO source_items (id,source_id,external_id,occurred_at,published_at,title,summary,canonical_url,location_id,content_hash,rights_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(itemId,sourceId,entry.externalId,`${date}T00:00:00+09:00`,entry.publishedAt,entry.title,entry.summary,entry.url,placeId,contentHash,'情報源ごとの利用条件を確認'),
      env.DB.prepare('INSERT INTO events (id,occurred_on,location_id,category,importance,confidence,status) VALUES (?,?,?,?,?,?,?)').bind(eventId,date,placeId,'local',Math.round(20 + source.trust_weight * 30),source.trust_weight,'ready'),
      env.DB.prepare('INSERT INTO event_sources (event_id,source_item_id) VALUES (?,?)').bind(eventId,itemId),
      env.DB.prepare('INSERT INTO generation_jobs (id,event_id,prompt_version) VALUES (?,?,?)').bind(jobId,eventId,'v1')
    ]);
    result.push({id:itemId, job_id:jobId});
  }
  return json({ source: source.name, date, found: entries.length, imported: result.length, items: result }, 201);
}
type CollectionProfile = { collector:string; config_json:string };
type QueuedRequest = { id:string; issue_date:string; place_id:string };
type CollectionSummary = { queued_requests:number; generating_requests:number; failed_requests:number };
async function recoverStaleJobs(env: Env) {
  await env.DB.prepare("UPDATE generation_jobs SET status='pending', lock_token=NULL WHERE status='processing' AND locked_at < datetime('now','-30 minutes')").run();
}
async function collectQueuedRequests(env: Env, editionId: string|null = null): Promise<CollectionSummary> {
  const requests = editionId
    ? await env.DB.prepare("SELECT id,issue_date,place_id FROM edition_requests WHERE status='queued' AND edition_id=? ORDER BY requested_at LIMIT 1").bind(editionId).all<QueuedRequest>()
    : await env.DB.prepare("SELECT id,issue_date,place_id FROM edition_requests WHERE status='queued' ORDER BY requested_at LIMIT 8").all<QueuedRequest>();
  const summary: CollectionSummary = { queued_requests: requests.results.length, generating_requests: 0, failed_requests: 0 };
  for (const request of requests.results) {
    const claimed = await env.DB.prepare("UPDATE edition_requests SET status='collecting',updated_at=?,error=NULL WHERE id=? AND status='queued'").bind(iso(),request.id).run();
    if (!claimed.meta.changes) continue;
    const profiles = await env.DB.prepare('SELECT collector,config_json FROM collection_profiles WHERE place_id=? AND active=1 ORDER BY id').bind(request.place_id).all<CollectionProfile>();
    if (!profiles.results.length) {
      await env.DB.prepare("UPDATE edition_requests SET status='failed',error=?,updated_at=? WHERE id=?").bind('この場所には有効な収集プロファイルがありません。',iso(),request.id).run();
      summary.failed_requests += 1;
      console.error({ event: 'collection_profile_missing', request_id: request.id, place_id: request.place_id });
      continue;
    }
    const errors: string[] = [];
    for (const profile of profiles.results) {
      try {
        const config = JSON.parse(profile.config_json) as Record<string, unknown>;
        const collectorRequest = new Request('https://internal/collect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...config, date: request.issue_date, place_id: request.place_id }) });
        const response = profile.collector === 'jma_daily'
          ? await collectJmaDaily(collectorRequest, env)
          : profile.collector === 'jma_earthquake_catalog'
            ? await collectJmaEarthquakeCatalog(collectorRequest, env)
            : bad('収集プロファイルの設定が不正です');
        if (!response.ok) {
          const payload = await response.json() as { error?:string };
          throw new Error(payload.error || `収集に失敗しました (${response.status})`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '収集に失敗しました';
        errors.push(`${profile.collector}: ${message}`);
        console.error({ event: 'collection_failed', request_id: request.id, place_id: request.place_id, collector: profile.collector, error: message });
      }
    }
    if (errors.length) {
      await env.DB.prepare("UPDATE edition_requests SET status='failed',error=?,updated_at=? WHERE id=?").bind(errors.join(' / ').slice(0, 1000),iso(),request.id).run();
      summary.failed_requests += 1;
    } else {
      await env.DB.prepare("UPDATE edition_requests SET status='generating',updated_at=? WHERE id=?").bind(iso(),request.id).run();
      summary.generating_requests += 1;
    }
  }
  return summary;
}
async function collectPending(request: Request, env: Env) {
  const input = await body(request);
  const editionId = typeof input.edition_id === 'string' && input.edition_id.trim() ? input.edition_id.trim() : null;
  if (editionId) {
    const edition = await env.DB.prepare('SELECT id FROM editions WHERE id=?').bind(editionId).first();
    if (!edition) return bad('edition_id が見つかりません', 404);
  }
  await recoverStaleJobs(env);
  return json(await collectQueuedRequests(env, editionId));
}
async function claimJob(request: Request, env: Env) {
  const input = await body(request);
  const requestedEditionId = typeof input.edition_id === 'string' && input.edition_id.trim() ? input.edition_id.trim() : null;
  const edition = requestedEditionId
    ? await env.DB.prepare('SELECT id,issue_date,place_id FROM editions WHERE id=?').bind(requestedEditionId).first<{id:string;issue_date:string;place_id:string}>()
    : await env.DB.prepare("SELECT e.id,e.issue_date,e.place_id FROM generation_jobs j JOIN events event ON event.id=j.event_id JOIN editions e ON e.issue_date=event.occurred_on AND e.place_id=event.location_id JOIN edition_requests request ON request.edition_id=e.id WHERE j.status='pending' ORDER BY j.created_at LIMIT 1").first<{id:string;issue_date:string;place_id:string}>();
  if (!edition) return requestedEditionId ? bad('edition_id が見つかりません', 404) : json({ job: null });
  for (let i=0;i<4;i++) { const job = await env.DB.prepare("SELECT j.id FROM generation_jobs j JOIN events e ON e.id=j.event_id WHERE j.status='pending' AND e.occurred_on=? AND e.location_id=? ORDER BY j.created_at LIMIT 1").bind(edition.issue_date,edition.place_id).first<{id:string}>(); if (!job) return json({ job: null }); const token = id(); const updated = await env.DB.prepare("UPDATE generation_jobs SET status='processing', lock_token=?, locked_at=?, attempts=attempts+1 WHERE id=? AND status='pending'").bind(token,iso(),job.id).run(); if (!updated.meta.changes) continue;
    const data = await env.DB.prepare(`SELECT j.id job_id,j.lock_token,j.prompt_version,e.id event_id,e.occurred_on,e.category,e.importance,e.location_id FROM generation_jobs j JOIN events e ON e.id=j.event_id WHERE j.id=?`).bind(job.id).first();
    const sources = await env.DB.prepare(`SELECT si.id,si.title,si.summary,si.text_r2_key,si.canonical_url,s.name source_name FROM event_sources es JOIN source_items si ON si.id=es.source_item_id JOIN sources s ON s.id=si.source_id WHERE es.event_id=?`).bind((data as {event_id:string}).event_id).all();
    const hydrated = await Promise.all(sources.results.map(async (s: Record<string,unknown>) => ({...s, text: typeof s.text_r2_key === 'string' ? await (await env.ARCHIVE.get(s.text_r2_key))?.text() : null })));
    return json({ edition_id: edition.id, job: data, sources: hydrated }); }
  return bad('ジョブのロックに失敗しました',409);
}
async function completeJob(request: Request, env: Env, jobId: string) {
  const b = await body(request); const job = await env.DB.prepare("SELECT event_id,prompt_version,lock_token FROM generation_jobs WHERE id=? AND status='processing'").bind(jobId).first<{event_id:string;prompt_version:string;lock_token:string}>();
  if (!job || job.lock_token !== b.lock_token) return bad('ジョブのロックが無効です',409);
  const editionId = string(b.edition_id,'edition_id'), section = string(b.section,'section'); if (!categories.has(section)) return bad('section が不正です');
  const articleId = id(), sourceIds = Array.isArray(b.source_item_ids) ? b.source_item_ids.filter((x):x is string=>typeof x==='string') : [];
  if (!sourceIds.length) return bad('source_item_ids は1件以上必要です');
  await env.DB.batch([env.DB.prepare('INSERT INTO articles (id,edition_id,event_id,section,headline,deck,body,importance,model,prompt_version) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(articleId,editionId,job.event_id,section,string(b.headline,'headline'),string(b.deck,'deck'),string(b.body,'body'),Number(b.importance ?? 50),string(b.model,'model'),job.prompt_version), ...sourceIds.map((s,n)=>env.DB.prepare('INSERT INTO article_sources (article_id,source_item_id,display_order) VALUES (?,?,?)').bind(articleId,s,n)), env.DB.prepare("UPDATE generation_jobs SET status='completed',completed_at=?,lock_token=NULL WHERE id=?").bind(iso(),jobId)]);
  return json({ id: articleId },201);
}

export default { async fetch(request: Request, env: Env): Promise<Response> { const url = new URL(request.url), path = url.pathname;
  try { if (request.method==='GET' && path==='/') return pageResponse(); if (request.method==='GET' && (path==='/editions'||path==='/editions/')) return collectionPageResponse('editions'); const webEditionMatch=path.match(/^\/editions\/([^/]+)$/); if (request.method==='GET' && webEditionMatch) return editionPage(env,webEditionMatch[1]); if (request.method==='GET' && (path==='/edition-requests'||path==='/edition-requests/')) return collectionPageResponse('edition-requests'); if (request.method==='GET' && path==='/edition-requests/new') return pageResponse(url.searchParams.get('date'), url.searchParams.get('place')); const webRequestMatch=path.match(/^\/edition-requests\/([^/]+)$/); if (request.method==='GET' && webRequestMatch) return editionRequestPage(env,webRequestMatch[1]); if (request.method==='GET' && path==='/api/v1/places') return v1Places(env); if (request.method==='GET' && path==='/api/v1/editions') return url.searchParams.has('date') || url.searchParams.has('place') ? v1Edition(request,env) : v1EditionList(request,env); const editionMatch=path.match(/^\/api\/v1\/editions\/([^/]+)$/); if (request.method==='GET' && editionMatch) return v1EditionById(request,env,editionMatch[1]); if (request.method==='GET' && path==='/api/v1/edition-requests') return url.searchParams.has('date') || url.searchParams.has('place') ? v1EditionRequest(request,env) : v1EditionRequestList(request,env); const editionRequestRetryMatch=path.match(/^\/api\/v1\/edition-requests\/([^/]+)\/retries$/); if (request.method==='POST' && editionRequestRetryMatch) return retryV1EditionRequest(env,editionRequestRetryMatch[1]); const editionRequestMatch=path.match(/^\/api\/v1\/edition-requests\/([^/]+)$/); if (request.method==='GET' && editionRequestMatch) return v1EditionRequestById(request,env,editionRequestMatch[1]); if (request.method==='POST' && path==='/api/v1/edition-requests') return createV1EditionRequest(request,env); if (request.method==='GET' && path==='/api/edition') return edition(request,env); if (request.method==='GET' && path==='/api/edition-status') return editionRequestStatus(request,env); if (request.method==='POST' && path==='/api/edition-requests') return createEditionRequest(request,env);
    if (!path.startsWith('/internal/')) return new Response('Not found',{status:404}); if (!authorized(request,env)) return new Response('Unauthorized',{status:401});
    if (request.method==='POST' && path==='/internal/sources') return createSource(request,env); if (request.method==='POST' && path==='/internal/source-items') return createSourceItem(request,env); if (request.method==='POST' && path==='/internal/events') return createEvent(request,env); if (request.method==='POST' && path==='/internal/editions') return createEdition(request,env); if (request.method==='POST' && path==='/internal/collect/pending') return collectPending(request,env); if (request.method==='POST' && path==='/internal/collect/jma/daily') return collectJmaDaily(request,env); if (request.method==='POST' && path==='/internal/collect/jma/earthquakes') return collectJmaEarthquakeCatalog(request,env); if (request.method==='POST' && path==='/internal/collect/feed') return collectFeed(request,env); if (request.method==='POST' && path==='/internal/jobs/claim') return claimJob(request,env); const m=path.match(/^\/internal\/jobs\/([^/]+)\/complete$/); if (request.method==='POST' && m) return completeJob(request,env,m[1]); return new Response('Not found',{status:404});
  } catch (error) { console.error(error); return bad(error instanceof Error ? error.message : '内部エラー'); } },
} satisfies ExportedHandler<Env>;
