# REST API 設計（v1）

最終更新: 2026-08-07

## 方針

- 正式APIは `/api/v1` に固定する。現在の `/api/*` と `/internal/*` はMVPの互換用で、v1実装後に段階的に置き換える。
- 読み取りはJSONのみ。HTML紙面は `/` がv1 APIを呼んで描画する。
- 「紙面を作る」は非同期処理であるため、作成依頼は `202 Accepted`、進行状況は依頼リソースで返す。
- 公開APIは紙面・場所・作成依頼だけを扱う。出典の原文、収集設定、LLMジョブ、レビュー操作は内部APIへ分離する。
- IDはUUID、時刻はRFC 3339 UTC、日付は `YYYY-MM-DD`、場所は安定した `place_id` を使う。

## 共通規約

### HTTP

| 項目 | 規約 |
|---|---|
| Content-Type | リクエスト・レスポンスとも `application/json; charset=utf-8` |
| 成功 | `200` 取得・更新、`201` 同期作成、`202` 非同期受付、`204` 本体なし |
| 条件不一致 | `400` 入力不正、`404` 未存在、`409` 状態競合、`422` 意味的に処理不可 |
| 認証 | 公開は不要。内部は `Authorization: Bearer <token>`。ブラウザに内部トークンを渡さない。 |
| 冪等性 | `POST /edition-requests` と収集投入には `Idempotency-Key` を必須にする。サーバーは同一キー・同一主体の結果を24時間返す。 |
| ページング | 一覧は `limit`（既定20、最大100）と不透明な `cursor`。時刻やUUIDをクライアントが解釈しない。 |
| 追跡 | 応答ヘッダー `X-Request-Id` を返し、Workerログと結び付ける。 |

### エラー形式

RFC 9457のProblem Detailsに寄せ、本文は次で統一する。

```json
{
  "type": "https://api.timemachine-times.example/problems/invalid-date",
  "title": "入力値が不正です",
  "status": 400,
  "detail": "date は YYYY-MM-DD 形式で指定してください。",
  "request_id": "01J..."
}
```

利用者向けの日本語は `title` と `detail` にだけ置く。アプリ側の分岐は `type` を使う。

## 公開API

## HTMLリソース

HTMLも同じリソース名を使う。HTMLは対応するv1 APIだけを呼び、データの二重実装をしない。

| メソッド | パス | 用途 |
|---|---|---|
| `GET` | `/editions/` | 完成済み紙面の一覧 |
| `GET` | `/editions/{edition_id}` | 完成済み紙面を読む |
| `GET` | `/edition-requests/` | 紙面作成依頼の一覧 |
| `GET` | `/edition-requests/new?date=…&place=…` | 紙面作成依頼フォーム |
| `GET` | `/edition-requests/{request_id}` | 作成依頼の進行状況 |

### 場所

| メソッド | パス | 用途 |
|---|---|---|
| `GET` | `/api/v1/places` | 作成フォームの場所一覧 |
| `GET` | `/api/v1/places/{place_id}` | 表示名・タイムゾーン等 |

```json
{"data":[{"id":"tokyo","name":"東京都","kind":"prefecture","timezone":"Asia/Tokyo"}],"next_cursor":null}
```

### 紙面

| メソッド | パス | 用途 |
|---|---|---|
| `GET` | `/api/v1/editions` | 完成済み紙面の一覧 |
| `GET` | `/api/v1/editions?date=2025-01-17&place=tokyo` | 指定日の完成済み紙面 |
| `GET` | `/api/v1/editions/{edition_id}` | IDで完成済み紙面 |

未完成の紙面は `404 edition-not-ready` とする。進行状況の問い合わせは紙面ではなく依頼リソースが担当する。

```json
{
  "data": {
    "id": "ed6b...",
    "issue_date": "2025-01-17",
    "place": {"id":"tokyo","name":"東京都"},
    "status": "published",
    "articles": [{"id":"367c...","section":"weather","headline":"…","deck":"…","body":"…","importance":50,"sources":[{"name":"気象庁 過去の気象データ","url":"https://…"}]}]
  }
}
```

### 紙面作成依頼

| メソッド | パス | 用途 |
|---|---|---|
| `POST` | `/api/v1/edition-requests` | 日付・場所の紙面制作を依頼 |
| `POST` | `/api/v1/edition-requests/{request_id}/retries` | 失敗した依頼を収集待ちへ戻す |
| `GET` | `/api/v1/edition-requests/{request_id}` | 個別依頼の進行状況 |
| `GET` | `/api/v1/edition-requests` | 紙面作成依頼の一覧 |
| `GET` | `/api/v1/edition-requests?date=…&place=…` | 同じ日付・場所の依頼を検索 |

作成リクエスト:

```json
{"issue_date":"2025-01-18","place_id":"tokyo","edition_name":"朝刊"}
```

応答は `202`。同一の `issue_date` と `place_id` が既にあれば、新規依頼を増やさず、既存リソースを `200` で返す。

```json
{
  "data": {
    "id":"bf3d...",
    "issue_date":"2025-01-18",
    "place_id":"tokyo",
    "edition_id":"0a1c...",
    "state":"queued",
    "stage":"waiting_for_sources",
    "message":"依頼を受け付けました。公開記録の収集・確認を待っています。",
    "created_at":"2026-08-07T…Z",
    "updated_at":"2026-08-07T…Z"
  }
}
```

`state` は `queued | processing | completed | failed | cancelled`、`stage` は `waiting_for_sources | collecting | waiting_for_llm | collection_failed | review | published` とする。既存紙面に作成依頼レコードがない移行期間は `id`、`created_at`、`updated_at` が `null` になり得る。状態遷移は内部APIだけが変更できる。

再作成は `failed` の依頼だけを受け付け、`queued` に戻す。`queued`・`processing`・`completed` は `409 edition-request-not-retryable` とする。完成済み紙面には再作成操作を表示しない。

## 内部API

`/api/v1/internal/*` はバッチ、収集アダプタ、管理画面だけが使う。公開CORSを付けない。

| メソッド | パス | 用途 |
|---|---|---|
| `GET` | `/api/v1/internal/edition-requests?state=queued` | 収集対象の依頼一覧 |
| `PATCH` | `/api/v1/internal/edition-requests/{id}` | 状態・失敗理由・版の更新 |
| `POST` | `/api/v1/internal/sources` | 情報源の登録 |
| `POST` | `/api/v1/internal/source-items` | 取得済みの根拠を投入 |
| `POST` | `/api/v1/internal/events` | 根拠をイベントへ束ねる |
| `POST` | `/api/v1/internal/collect/pending` | LLMバッチ開始時に依頼済み紙面の公開記録を収集 |
| `POST` | `/api/v1/internal/generation-job-leases` | LLMワーカーが次のジョブをリース取得 |
| `PUT` | `/api/v1/internal/generation-jobs/{id}/article` | リーストークン付きで要約記事を確定 |
| `PATCH` | `/api/v1/internal/articles/{id}` | レビュー状態の更新 |

ジョブ取得は副作用があるため、`GET /jobs/next` にはしない。`POST /generation-job-leases` で短い有効期限の `lease_token` を発行する。記事確定は同じトークンを `If-Match` か本文に付ける。期限切れのリースは再取得可能にする。

## 現行MVPからの移行

| 現行 | v1の移行先 |
|---|---|
| `GET /api/edition` | `GET /api/v1/editions` |
| `GET /api/edition-status` | `GET /api/v1/edition-requests` |
| `POST /api/edition-requests` | `POST /api/v1/edition-requests` |
| `POST /internal/sources` | `POST /api/v1/internal/sources` |
| `POST /internal/source-items` | `POST /api/v1/internal/source-items` |
| `POST /internal/events` | `POST /api/v1/internal/events` |
| `POST /internal/collect/pending` | `POST /api/v1/internal/collect/pending` |
| `POST /internal/jobs/claim` | `POST /api/v1/internal/generation-job-leases` |
| `POST /internal/jobs/{id}/complete` | `PUT /api/v1/internal/generation-jobs/{id}/article` |

現行の `POST /internal/jobs/claim` は本文の `edition_id` を省略できる。省略時は、紙面依頼に紐づき未処理ジョブを持つ版を自動選択する。指定時は、その版の日付・場所に一致する未処理ジョブだけをリースする。朝刊・夕刊のように同一日・同一場所に複数版を持たせる前に、ジョブへ `edition_id` を直接関連付けるスキーマへ移行する。

v1を実装したら、HTMLはv1だけを呼ぶ。旧APIは互換期間を設け、`Deprecation` と `Sunset` ヘッダーを付けてから削除する。
