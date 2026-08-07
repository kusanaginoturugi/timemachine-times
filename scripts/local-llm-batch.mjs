const base = process.env.TIMEMACHINE_API_URL;
const token = process.env.TIMEMACHINE_API_TOKEN;
const model = process.env.LLAMA_CPP_MODEL || 'translategemma-12b';
const llamaCpp = process.env.LLAMA_CPP_URL || 'http://127.0.0.1:8080/v1/chat/completions';
const editionId = process.env.TIMEMACHINE_EDITION_ID;
if (!base || !token) throw new Error('TIMEMACHINE_API_URL, TIMEMACHINE_API_TOKEN を設定してください');
const api = (path, init={}) => fetch(`${base}${path}`, { ...init, headers: { authorization:`Bearer ${token}`, 'content-type':'application/json', ...(init.headers||{}) } });
const responseJson = async response => {
  const text = await response.text();
  try { return JSON.parse(text); }
  catch { return { error: text || `HTTP ${response.status}` }; }
};
const parseModelJson = value => {
  const text = String(value || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const first = text.indexOf('{'), last = text.lastIndexOf('}');
  if (first < 0 || last < first) throw new Error('LLMの応答にJSONオブジェクトがありません');
  return JSON.parse(text.slice(first, last + 1));
};
const collectedResponse = await api('/internal/collect/pending',{method:'POST',body:JSON.stringify(editionId ? {edition_id: editionId} : {})});
const collected = await responseJson(collectedResponse);
if (!collectedResponse.ok) throw new Error(`収集開始失敗: ${collected.error || collected.detail || collectedResponse.status}`);
if (collected.queued_requests) console.log(`collected ${collected.queued_requests} edition request(s)`);
let generatedCount = 0;
while (true) {
  const claimedResponse = await api('/internal/jobs/claim',{method:'POST',body:JSON.stringify(editionId ? {edition_id: editionId} : {})});
  const claimed = await responseJson(claimedResponse);
  if (!claimedResponse.ok) throw new Error(`ジョブ取得失敗: ${claimed.error || claimed.detail || claimedResponse.status}`);
  if (!claimed.job) break;
  const plain = value => String(value || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const facts = claimed.sources.map(s => `SOURCE_ID: ${s.id}\nSOURCE: ${s.source_name}\nTITLE: ${s.title}\nURL: ${s.canonical_url}\nEXTRACTED_FACTS: ${s.summary || ''}\nSOURCE_TEXT: ${plain(s.text || '').slice(0, 12000)}`).join('\n\n');
  const prompt = `あなたは根拠を捏造しない日本語の新聞編集者。対象日は ${claimed.job.occurred_on}、記事カテゴリは ${claimed.job.category}。以下の出典だけを使い、対象日の行・記述だけを根拠に記事要約を作る。出典にない数字、固有名詞、因果、評価は書かない。不確かな内容は断定しない。JSONだけを返す。section は ${claimed.job.category} を使う。\n\n${facts}\n\nJSON: {"section":"${claimed.job.category}","headline":"","deck":"","body":"","importance":50,"source_item_ids":["..."]}`;
  const res = await fetch(llamaCpp,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model,stream:false,temperature:0.2,max_tokens:900,response_format:{type:'json_object'},messages:[{role:'user',content:prompt}]})});
  if (!res.ok) throw new Error(`LLM error: ${await res.text()}`);
  const response = await res.json();
  const generated = parseModelJson(response.choices?.[0]?.message?.content);
  const extractedFacts = claimed.sources.map(s => s.summary).filter(Boolean).join(' ');
  generated.headline ||= `${claimed.job.occurred_on}の気象観測`;
  generated.deck ||= extractedFacts;
  generated.body ||= extractedFacts;
  generated.importance = Number.isFinite(Number(generated.importance)) ? Number(generated.importance) : 15;
  generated.source_item_ids = Array.isArray(generated.source_item_ids) && generated.source_item_ids.length ? generated.source_item_ids : claimed.sources.map(s => s.id);
  generated.section = claimed.job.category; generated.lock_token = claimed.job.lock_token; generated.edition_id=claimed.edition_id; generated.model=model;
  const completed = await api(`/internal/jobs/${claimed.job.job_id}/complete`,{method:'POST',body:JSON.stringify(generated)});
  if (!completed.ok) throw new Error(`登録失敗: ${await completed.text()}`);
  generatedCount += 1;
  console.log(`generated ${claimed.job.job_id}`);
}
if (!generatedCount) console.log(editionId ? `no pending jobs for edition ${editionId}` : 'no pending jobs for requested editions');
