# manaba Extension

千葉工業大学 manaba (`cit.manaba.jp`) を含む `*.manaba.jp` 向けのクロスブラウザ拡張機能（Chrome / Edge / Firefox・Windows / macOS 対応）です。

## 主な機能

1. **提出ファイルのリネーム**
   - レポート等の `<input type="file">` 横に「リネーム」ボタンを表示し、アップロード前にブラウザ上でファイル名を変更できます（Windows / macOS の禁止文字サニタイズ・拡張子補完付き）。
   - アップロード済み／下書き保存済みファイル一覧の横にも「リネーム」ボタンを表示し、元のファイル内容を安全に取得した上で削除・再アップロードによるリネームを行います。

1. **`.key` ファイルの自動 `.pdf` 変換 & 事前プレビュー（追加サーバー不要）**
   - manaba の `.key` を含むページを読み込んだ段階でバックグラウンドにて事前 `.pdf` 変換し、各 `.key` 横に「**PDF表示**」プレビューボタンを追加します（クリックで即時ブラウザ内蔵ビューア表示、リンククリックでの `.pdf` 保存もキャッシュから即完了）。
   - 内蔵プレビュー PDF（`QuickLook/Preview.pdf`）の抽出に加え、内蔵プレビューを含まない近年の `.key` ファイルもブラウザ内の純 JS レンダラで `.pdf` へ変換します。
   - Keynote / LibreOffice による高忠実度変換を併用したい場合のみ、同梱の `deno task converter`（[converter/README.md](converter/README.md) 参照）等のエンドポイント URL をポップアップから任意指定できます（未設定でも変換できます）。
   - 変換できない場合でも「元の `.key` を保存」設定によりファイルを取り逃がさず保存できます。

1. **manaba プレビューの複数同時ウィンドウ表示**
   - manaba 標準の「表示」ボタン（1 ウィンドウしか開けない仕様）を補完し、クリックごとに固有ウィンドウ名で開いて複数の資料や変換済み `.key` PDF を同時に並べて閲覧できます。

## インストール

[GitHub Releases](https://github.com/iotaish/manaba-extension/releases/latest) から、お使いのブラウザ向けのファイルを導入してください。

- **Firefox**: `vX_Y_Z.xpi` をダウンロードし、Firefox のアドオン管理画面（`about:addons`）へドラッグ＆ドロップしてインストールします（以降は自動更新されます）。
- **Chrome / Edge**: `vX_Y_Z.zip` をダウンロードして展開し、`chrome://extensions`（または `edge://extensions`）でデベロッパーモードを有効にして「パッケージ化されていない拡張機能を読み込む」から展開フォルダを選択します。

ローカルビルド・開発者モードでの読み込み手順は [CONTRIBUTING.md](.github/CONTRIBUTING.md) を参照してください。

## プライバシー・サポート・開発

- **プライバシーポリシー**: [PRIVACY.md](PRIVACY.md)
- **サポート・お問い合わせ**: [SUPPORT.md](.github/SUPPORT.md)
- **セキュリティ報告**: [SECURITY.md](.github/SECURITY.md)
- **開発・コントリビュート・リリース手順**: [CONTRIBUTING.md](.github/CONTRIBUTING.md) / [CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md)
