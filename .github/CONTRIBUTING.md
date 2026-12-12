# コントリビューションガイド (Contributing Guide)

`manaba Extension` へのコントリビュートを検討いただきありがとうございます。バグ報告、機能要望、ドキュメント改善、コード修正のいずれも歓迎します。

本プロジェクトに参加する際は、[行動規範 (CODE_OF_CONDUCT.md)](CODE_OF_CONDUCT.md) を遵守してください。

## 目次 <!-- omit in toc -->

- [コントリビュートの方法](#コントリビュートの方法)
- [開発環境のセットアップ](#開発環境のセットアップ)
- [開発・検証コマンド](#開発検証コマンド)
- [コーディング・設計方針](#コーディング設計方針)
- [プルリクエストの手順](#プルリクエストの手順)
- [リリース・`.xpi` 署名運用（メンテナー向け）](#リリースxpi-署名運用メンテナー向け)
- [セキュリティとプライバシー](#セキュリティとプライバシー)

## コントリビュートの方法

- **バグ報告**: [バグ報告テンプレート](ISSUE_TEMPLATE/bug_report.yml) を利用し、再現手順・環境（OS / ブラウザ / 拡張機能バージョン）・エラーログを添えて Issue を作成してください。
- **機能要望**: [機能要望テンプレート](ISSUE_TEMPLATE/feature_request.yml) を利用し、解決したい課題と期待する動作を記載してください。
- **質問・サポート**: [SUPPORT.md](SUPPORT.md) を参照してください。
- **脆弱性の報告**: 公開 Issue には記載せず、[SECURITY.md](SECURITY.md) の手順に従って報告してください。

## 開発環境のセットアップ

### 前提ツール

- [Deno](https://deno.com/) v2.x
- Git
- 動作確認用のブラウザ（Google Chrome / Microsoft Edge / Mozilla Firefox のいずれか）

### リポジトリの取得とサブモジュール初期化

`vendor/key2pdf/` は Git サブモジュールとして管理されています。クローン時または取得後に必ず初期化してください。

```sh
git clone git@github.com:iotaish/manaba-extension.git
cd manaba-extension
git submodule update --init --recursive
```

### ブラウザへのローカル読み込み

1. **Chrome / Edge**:
   - `deno task package` を実行して `dist/chromium/` を生成します。
   - `chrome://extensions`（または `edge://extensions`）で「デベロッパーモード」を有効にし、「パッケージ化されていない拡張機能を読み込む」から `dist/chromium/` を選択します。

1. **Firefox**:
   - `about:debugging#/runtime/this-firefox` を開きます。
   - 「一時的なアドオンを読み込む」から [source_code/manifest.json](../source_code/manifest.json) を選択します（AMO 審査提出用アーカイブが必要な場合は `deno task package` により `dist/manaba-extension_firefox_v*.zip` / `dist/manaba-extension_source_v*.zip` も生成されます）。

## 開発・検証コマンド

[deno.json](../deno.json) に定義されたタスクを使用します。PR 作成前には必ず `deno task check` を実行してください。

```sh
deno task check         # フォーマットチェック + lint + 型チェック + テスト一括実行
deno task fmt           # コードフォーマットの自動適用
deno task fmt:check     # フォーマットチェックのみ実行
deno task lint          # Deno lint の実行
deno task test          # ユニットテストの実行
deno task sync:key2pdf  # key2pdf サブモジュールをビルドし source_code/vendor/ へ同期
deno task package       # dist/ 配下に配布用パッケージを生成
deno task sign:xpi      # Firefox unlisted 署名済み .xpi を生成（.env に AMO API キーが必要）
```

## コーディング・設計方針

1. **クロスブラウザ互換性（MV3）**:
   - [source_code/manifest.json](../source_code/manifest.json) は Firefox MV3 を基準としています。Chrome / Edge 向けの変換は `deno task package` 時に [scripts/store_manifest.js](../scripts/store_manifest.js) が自動で行います。
   - ブラウザ API の呼び出しは直接 `chrome.*` / `browser.*` に依存せず、[source_code/shared/browser_api.js](../source_code/shared/browser_api.js) を経由してください。

1. **外部設定の集約**:
   - DOM セレクタ、UI 文言、デフォルト設定値などはコード内にハードコードせず、[source_code/config.json](../source_code/config.json) に定義してください。

1. **`key2pdf` サブモジュールの同期**:
   - `vendor/key2pdf/` を更新した場合は、必ず `deno task sync:key2pdf`（[scripts/sync_key2pdf.sh](../scripts/sync_key2pdf.sh)）を実行して [source_code/vendor/key2pdf.bundle.js](../source_code/vendor/key2pdf.bundle.js) を再生成・コミットしてください。
   - CI（[.github/workflows/ci.yml](workflows/ci.yml)）では `sh scripts/sync_key2pdf.sh --check` により同期の整合性を検証しています。

1. **フォーマットとスタイル**:
   - [deno.json](../deno.json) の `fmt` / `lint` 設定（インデント幅 2、行幅 100、ダブルクォート）に従ってください。

## プルリクエストの手順

1. `main` ブランチから作業用ブランチを作成してください。
1. 変更を加え、対応するユニットテストを `tests/` に追加・更新してください。
1. 以下を実行し、すべて成功することを確認してください。

   ```sh
   sh scripts/sync_key2pdf.sh --check
   deno task check
   ```

1. コミットメッセージは Conventional Commits 形式（例: `feat(content): ...`、`fix(shared): ...`、`docs: ...`）を推奨します。
1. [プルリクエストテンプレート](PULL_REQUEST_TEMPLATE.md) の項目に沿って変更内容と動作確認結果を記入し、PR を作成してください。

## リリース・`.xpi` 署名運用（メンテナー向け）

### GitHub Actions による自動リリース（`release.yml`）

[source_code/manifest.json](../source_code/manifest.json) の `version` と [updates.json](../updates.json) を更新して `main` へマージ（または `workflow_dispatch` を手動実行）すると、[.github/workflows/release.yml](workflows/release.yml) が以下を実行して GitHub Release を公開します。

1. `scripts/sync_key2pdf.sh --check` による `key2pdf` バンドルのビルド整合性検証
1. `scripts/package.sh` による `vX_Y_Z.zip`（Chrome / Edge 向け）の生成とリリース添付
1. GitHub Secrets に `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` が設定されている場合、`scripts/sign_xpi.sh` で Mozilla AMO unlisted 署名を自動取得し、`vX_Y_Z.xpi` を同リリースへ添付（同タグへ既に `.xpi` が添付済みの再実行時は重複署名をスキップ）

### 手動での `.xpi` 署名・Secrets 登録（任意）

ローカル環境から手動で署名・アップロードする場合は、[Mozilla AMO API キー管理](https://addons.mozilla.org/developers/addon/api/key/) でキーを発行し、プロジェクト直下の `.env`（`.gitignore` 済みのためコミット禁止）へ記載します。

```sh
# .env の記載例
AMO_JWT_ISSUER=user:xxxx:xxx
AMO_JWT_SECRET=xxxxxxxxxxxxxxxx
```

```sh
gh secret set -f .env             # GitHub Secrets へ一括登録する場合
deno task sign:xpi                # dist/vX_Y_Z.xpi をローカル生成（background_sw.js は自動除外）
sh scripts/sign_xpi.sh --upload   # 既存の GitHub Release vX.Y.Z へ .xpi をアップロード
```

### ストア公開手順

- [Firefox / Chrome / Edge ストア公開手順・審査テンプレート](../docs/STORE_SUBMISSION.md)

## セキュリティとプライバシー

- 本拡張機能は個人情報を一切収集・外部送信しない方針で設計されています（[PRIVACY.md](../PRIVACY.md) 参照）。外部通信を伴う変更は原則として受け入れられません。
- `.env` ファイルや Mozilla AMO API キーなどの機密情報を絶対にコミットしないでください。
- セキュリティ上の問題を発見した場合は、[SECURITY.md](SECURITY.md) を参照して非公開で報告してください。
