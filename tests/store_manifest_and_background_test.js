import assert from "node:assert/strict";
import { buildChromiumManifest } from "../scripts/store_manifest.js";

globalThis.__MANABA_EXT_TEST__ = true;
await import("../source_code/shared/browser_api.js");
await import("../source_code/shared/filename_utils.js");
await import("../source_code/shared/zip_reader.js");
await import("../source_code/shared/pdf_builder.js");
await import("../source_code/shared/iwork_pdf_renderer.js");
await import("../source_code/shared/key_converter.js");
await import("../source_code/shared/config_loader.js");
await import("../source_code/background.js");

const { ManabaBackgroundService } = globalThis.ManabaExt;

Deno.test("buildChromiumManifest: Chrome/Edge MV3 向けに service_worker 構成へ変換し gecko 設定を除外する", async () => {
  const manifestUrl = new URL("../source_code/manifest.json", import.meta.url);
  const firefoxManifest = JSON.parse(await Deno.readTextFile(manifestUrl));
  const chromiumManifest = buildChromiumManifest(firefoxManifest);

  assert.equal(chromiumManifest.manifest_version, 3);
  assert.equal("browser_specific_settings" in chromiumManifest, false);
  assert.equal(
    firefoxManifest.browser_specific_settings.gecko.update_url,
    "https://raw.githubusercontent.com/iotaish/manaba-extension/main/updates.json",
  );
  assert.equal("scripts" in chromiumManifest.background, false);
  assert.equal(chromiumManifest.background.service_worker, "background_sw.js");
  assert.equal(chromiumManifest.version, firefoxManifest.version);

  const swStat = await Deno.stat(
    new URL(`../source_code/${chromiumManifest.background.service_worker}`, import.meta.url),
  );
  assert.equal(swStat.isFile, true);
});

Deno.test("manifest.json: gecko.update_url がリポジトリ直下の updates.json を指す", async () => {
  const manifestUrl = new URL("../source_code/manifest.json", import.meta.url);
  const manifest = JSON.parse(await Deno.readTextFile(manifestUrl));
  const updateUrl = manifest.browser_specific_settings.gecko.update_url;

  assert.equal(typeof updateUrl, "string");
  const parsed = new URL(updateUrl);
  assert.equal(parsed.hostname, "raw.githubusercontent.com");
  assert.equal(parsed.pathname, "/iotaish/manaba-extension/main/updates.json");
});

Deno.test("updates.json: addon ID と manifest.version に対応する .xpi リリース URL エントリを含む", async () => {
  const manifestUrl = new URL("../source_code/manifest.json", import.meta.url);
  const manifest = JSON.parse(await Deno.readTextFile(manifestUrl));
  const updatesUrl = new URL("../updates.json", import.meta.url);
  const updates = JSON.parse(await Deno.readTextFile(updatesUrl));

  const addonId = manifest.browser_specific_settings.gecko.id;
  const addonEntry = updates.addons?.[addonId];
  assert.ok(addonEntry, `updates.json に addons["${addonId}"] が必要です`);
  assert.ok(Array.isArray(addonEntry.updates), "addons 配下に updates 配列が必要です");

  const version = manifest.version;
  const entry = addonEntry.updates.find((u) => u.version === version);
  assert.ok(entry, `updates.json に version ${version} のエントリが必要です`);
  assert.match(
    entry.update_link,
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/v[^/]+\/[^/]+\.xpi$/,
  );

  const tag = /^\d+\.\d+$/.test(version) ? `v${version}.0` : `v${version}`;
  const file = `v${version.replaceAll(".", "_")}.xpi`;
  assert.ok(
    entry.update_link.includes(`/releases/download/${tag}/${file}`),
    `update_link は ${tag}/${file} を指すべきです: ${entry.update_link}`,
  );
});

Deno.test("background_sw.js: importScripts のスクリプト順が Firefox manifest.background.scripts と一致する", async () => {
  const manifestUrl = new URL("../source_code/manifest.json", import.meta.url);
  const manifest = JSON.parse(await Deno.readTextFile(manifestUrl));
  const swText = await Deno.readTextFile(
    new URL("../source_code/background_sw.js", import.meta.url),
  );

  const imported = Array.from(swText.matchAll(/"([^"]+\.js)"/g), (m) => m[1]);
  assert.deepEqual(imported, manifest.background.scripts);
});

Deno.test("ManabaBackgroundService: 依存モジュール欠落なく初期化・リスナー登録できる", () => {
  let installedListener = null;
  let messageListener = null;
  let headersListener = null;
  let downloadCreatedListener = null;

  const origBrowser = globalThis.browser;
  const origChrome = globalThis.chrome;
  globalThis.browser = undefined;
  globalThis.chrome = {
    runtime: {
      onInstalled: { addListener: (fn) => (installedListener = fn) },
      onMessage: { addListener: (fn) => (messageListener = fn) },
    },
    webRequest: {
      onHeadersReceived: { addListener: (fn) => (headersListener = fn) },
    },
    downloads: {
      onCreated: { addListener: (fn) => (downloadCreatedListener = fn) },
      onChanged: { addListener: () => {} },
    },
  };

  try {
    const service = new ManabaBackgroundService();
    service.init();
    assert.equal(typeof installedListener, "function");
    assert.equal(typeof messageListener, "function");
    assert.equal(typeof headersListener, "function");
    assert.equal(typeof downloadCreatedListener, "function");
  } finally {
    globalThis.browser = origBrowser;
    globalThis.chrome = origChrome;
  }
});
