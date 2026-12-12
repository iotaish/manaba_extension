// background.js — Service Worker / Background Script（設定初期化・.key 変換ブリッジ・ダウンロード監視）

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});
  const {
    BrowserApi,
    FilenameUtils,
    KeynoteConverter,
    ConfigLoader,
  } = root;

  const HEADER_CACHE_TTL_MS = 60_000;
  const BYPASS_CACHE_TTL_MS = 30_000;

  /**
   * 拡張機能のバックグラウンド処理（ダウンロード検知・変換・メッセージ処理）を統括するクラス
   */
  class ManabaBackgroundService {
    constructor() {
      this.converter = new KeynoteConverter();
      this.headerFilenameByUrl = new Map();
      this.bypassUrls = new Map();
      this.activeObjectUrls = new Map();
    }

    init() {
      const api = BrowserApi.getRawApi();
      if (!api) return;

      api.runtime?.onInstalled?.addListener(() => {
        this.#ensureDefaultSettings().catch((err) => {
          console.error("[manaba-ext] Failed to initialize default settings:", err);
        });
      });

      api.runtime?.onMessage?.addListener((message, sender, sendResponse) => {
        this.#handleMessage(message, sender)
          .then((res) => sendResponse(res))
          .catch((err) => {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return true;
      });

      api.webRequest?.onHeadersReceived?.addListener(
        (details) => this.#onHeadersReceived(details),
        { urls: ["https://*.manaba.jp/*"] },
        ["responseHeaders"],
      );

      api.downloads?.onCreated?.addListener((item) => {
        this.#onDownloadCreated(item).catch((err) => {
          console.error("[manaba-ext] Download interception error:", err);
        });
      });

      api.downloads?.onChanged?.addListener((delta) => {
        if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
          const objectUrl = this.activeObjectUrls.get(delta.id);
          if (objectUrl && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objectUrl);
            this.activeObjectUrls.delete(delta.id);
          }
        }
      });
    }

    async #ensureDefaultSettings() {
      const config = await ConfigLoader.load();
      const current = await ConfigLoader.getSettings(config);
      await ConfigLoader.saveSettings(config, current);
    }

    #pruneExpiredMaps() {
      const now = Date.now();
      for (const [key, entry] of this.headerFilenameByUrl.entries()) {
        if (now - entry.timestamp > HEADER_CACHE_TTL_MS) {
          this.headerFilenameByUrl.delete(key);
        }
      }
      for (const [key, expiresAt] of this.bypassUrls.entries()) {
        if (now > expiresAt) {
          this.bypassUrls.delete(key);
        }
      }
    }

    #onHeadersReceived(details) {
      this.#pruneExpiredMaps();
      const headers = details.responseHeaders || [];
      for (const header of headers) {
        if (String(header.name || "").toLowerCase() === "content-disposition") {
          const filename = FilenameUtils.extractFilenameFromContentDisposition(header.value || "");
          if (filename && FilenameUtils.isKeyFileNameOrUrl(filename)) {
            this.headerFilenameByUrl.set(details.url, {
              filename,
              timestamp: Date.now(),
            });
          }
        }
      }
    }

    async #handleMessage(message, sender) {
      const config = await ConfigLoader.load();
      switch (message?.type) {
        case "GET_SETTINGS": {
          const settings = await ConfigLoader.getSettings(config);
          return { ok: true, settings };
        }
        case "SAVE_SETTINGS": {
          const settings = await ConfigLoader.saveSettings(config, message.settings || {});
          return { ok: true, settings };
        }
        case "MARK_BYPASS_DOWNLOAD": {
          if (message.url) {
            this.bypassUrls.set(message.url, Date.now() + BYPASS_CACHE_TTL_MS);
          }
          return { ok: true };
        }
        case "FETCH_MANABA_HTML": {
          const url = String(message.url || "");
          if (!url) return { ok: false, reason: "missing_url" };
          const response = await fetch(url, { credentials: "include", cache: "no-store" });
          if (!response.ok) {
            return { ok: false, reason: `bg_http_${response.status}` };
          }
          const html = await response.text();
          if (!html) {
            return { ok: false, reason: "bg_empty_response" };
          }
          return { ok: true, html };
        }
        case "FETCH_KEY_BYTES": {
          const url = String(message.url || "");
          if (!url) return { ok: false, reason: "missing_url" };
          const response = await fetch(url, { credentials: "include" });
          if (!response.ok) {
            return { ok: false, reason: `bg_http_${response.status}` };
          }
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length === 0) {
            return { ok: false, reason: "bg_empty_response" };
          }
          return {
            ok: true,
            bytesBase64: BrowserApi.bytesToBase64(bytes),
          };
        }
        case "CONVERT_KEY_BYTES": {
          const settings = await ConfigLoader.getSettings(config);
          const bytes = BrowserApi.base64ToBytes(message.bytesBase64 || "");
          const result = await this.converter.convert(bytes, {
            filename: message.filename || "presentation.key",
            converterEndpointUrl: settings.converterEndpointUrl,
          });
          if (!result.ok) {
            return result;
          }
          return {
            ok: true,
            source: result.source,
            pdfBase64: BrowserApi.bytesToBase64(result.pdfBytes),
          };
        }
        case "DOWNLOAD_CONVERTED_PDF": {
          const pdfBytes = BrowserApi.base64ToBytes(message.pdfBase64 || "");
          const filename = FilenameUtils.toPdfFilename(message.filename || "presentation.key");
          const downloadId = await this.#saveBytesAsDownload(
            pdfBytes,
            filename,
            "application/pdf",
          );
          return { ok: true, downloadId, filename };
        }
        case "DOWNLOAD_ORIGINAL_KEY": {
          const url = String(message.url || "");
          if (!url) return { ok: false, error: "missing_url" };
          this.bypassUrls.set(url, Date.now() + BYPASS_CACHE_TTL_MS);
          const downloadId = await BrowserApi.download({
            url,
            filename: message.filename || undefined,
            conflictAction: "uniquify",
          });
          return { ok: true, downloadId, tabId: sender?.tab?.id };
        }
        default:
          return { ok: false, error: `Unknown message type: ${message?.type}` };
      }
    }

    async #onDownloadCreated(item) {
      this.#pruneExpiredMaps();
      const url = String(item?.finalUrl || item?.url || "");
      if (!url || url.startsWith("blob:") || url.startsWith("data:")) {
        return;
      }

      // 拡張機能自身が起動したバイパス・フォールバックダウンロードは再処理しない
      if (this.bypassUrls.has(url)) {
        this.bypassUrls.delete(url);
        return;
      }

      const config = await ConfigLoader.load();
      const settings = await ConfigLoader.getSettings(config);
      if (!settings.alwaysConvertKeyToPdf) {
        return;
      }

      const hostPattern = new RegExp(config.manaba.hostPattern, "i");
      const isFromManaba = this.#isManabaDownload(url, item.referrer, hostPattern);
      if (!isFromManaba) {
        return;
      }

      const headerEntry = this.headerFilenameByUrl.get(url);
      const candidateName = headerEntry?.filename || item.filename ||
        FilenameUtils.extractFilenameFromUrl(url);
      if (
        !FilenameUtils.isKeyFileNameOrUrl(candidateName) &&
        !FilenameUtils.isKeyFileNameOrUrl(url)
      ) {
        return;
      }

      // 元の .key ダウンロードをキャンセルし、PDF へ変換して再保存する
      try {
        await BrowserApi.cancelDownload(item.id);
        await BrowserApi.eraseDownload({ id: item.id });
      } catch {
        // 既に完了していた場合等は続行
      }

      const sourceFilename = candidateName || "presentation.key";
      const pdfFilename = FilenameUtils.toPdfFilename(sourceFilename);

      try {
        const response = await fetch(url, { credentials: "include" });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const keyBytes = new Uint8Array(await response.arrayBuffer());
        const result = await this.converter.convert(keyBytes, {
          filename: sourceFilename,
          converterEndpointUrl: settings.converterEndpointUrl,
        });

        if (result.ok) {
          await this.#saveBytesAsDownload(result.pdfBytes, pdfFilename, "application/pdf");
          this.#notifyTab(item.tabId, {
            type: "KEY_CONVERT_STATUS",
            ok: true,
            source: result.source,
            filename: pdfFilename,
          });
          return;
        }

        this.#notifyTab(item.tabId, {
          type: "KEY_CONVERT_STATUS",
          ok: false,
          reason: result.reason,
          filename: sourceFilename,
        });

        if (settings.keepOriginalKeyOnFail) {
          this.bypassUrls.set(url, Date.now() + BYPASS_CACHE_TTL_MS);
          await BrowserApi.download({ url, conflictAction: "uniquify" });
        }
      } catch (err) {
        this.#notifyTab(item.tabId, {
          type: "KEY_CONVERT_STATUS",
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
          filename: sourceFilename,
        });
        if (settings.keepOriginalKeyOnFail) {
          this.bypassUrls.set(url, Date.now() + BYPASS_CACHE_TTL_MS);
          await BrowserApi.download({ url, conflictAction: "uniquify" });
        }
      }
    }

    #isManabaDownload(url, referrer, hostPattern) {
      try {
        const parsed = new URL(url);
        if (hostPattern.test(parsed.hostname)) return true;
      } catch {
        // ignore
      }
      try {
        if (referrer) {
          const refParsed = new URL(referrer);
          if (hostPattern.test(refParsed.hostname)) return true;
        }
      } catch {
        // ignore
      }
      return false;
    }

    #notifyTab(tabId, payload) {
      if (typeof tabId !== "number" || tabId < 0) return;
      const api = BrowserApi.getRawApi();
      try {
        Promise.resolve(api?.tabs?.sendMessage?.(tabId, payload)).catch(() => {
          // タブが閉じられている場合等は無視
        });
      } catch {
        // タブが閉じられている場合等は無視
      }
    }

    async #saveBytesAsDownload(bytes, filename, mimeType) {
      const safeFilename = FilenameUtils.sanitizeFilename(filename, ".pdf").filename ||
        "output.pdf";
      // Firefox バックグラウンドは URL.createObjectURL を直接利用できる
      if (typeof URL.createObjectURL === "function") {
        const blob = new Blob([bytes], { type: mimeType });
        const blobUrl = URL.createObjectURL(blob);
        const downloadId = await BrowserApi.download({
          url: blobUrl,
          filename: safeFilename,
          conflictAction: "uniquify",
        });
        this.activeObjectUrls.set(downloadId, blobUrl);
        return downloadId;
      }

      // Chrome / Edge Service Worker は data: URL を使用
      const base64 = BrowserApi.bytesToBase64(bytes);
      const dataUrl = `data:${mimeType};base64,${base64}`;
      return await BrowserApi.download({
        url: dataUrl,
        filename: safeFilename,
        conflictAction: "uniquify",
      });
    }
  }

  root.ManabaBackgroundService = ManabaBackgroundService;

  if (!globalThis.__MANABA_EXT_TEST__) {
    const service = new ManabaBackgroundService();
    service.init();
  }
})();
