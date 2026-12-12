// scripts/collect_signed_xpi.js — AMO で承認済みとなった未回収の unlisted .xpi を取得し GitHub Release へアップロード

const AMO_API_BASE = "https://addons.mozilla.org/api/v5";

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Mozilla AMO API v5 用の HS256 JWT トークンを生成する
 * @param {string} issuer
 * @param {string} secret
 * @param {{ nowSeconds?: number, jti?: string }} [options]
 * @returns {Promise<string>}
 */
export async function createAmoJwt(issuer, secret, options = {}) {
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const jti = options.jti ?? crypto.randomUUID();
  const encoder = new TextEncoder();

  const header = toBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = toBase64Url(
    encoder.encode(
      JSON.stringify({
        iss: issuer,
        jti,
        iat: now,
        exp: now + 120,
      }),
    ),
  );

  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput)),
  );
  return `${signingInput}.${toBase64Url(signature)}`;
}

/**
 * GitHub Releases 一覧から .zip は存在するが .xpi が未アップロードのリリースを抽出する
 * @param {Array<{ tag_name?: string, draft?: boolean, assets?: Array<{ name?: string }> }>} releases
 * @returns {Array<{ tagName: string, version: string, xpiName: string }>}
 */
export function findPendingXpiReleases(releases) {
  const pending = [];
  for (const release of releases || []) {
    if (release?.draft) continue;
    const tagName = String(release?.tag_name || "");
    const match = tagName.match(/^v(\d+\.\d+\.\d+(?:\.\d+)?)$/);
    if (!match) continue;

    const version = match[1];
    const underscore = version.replaceAll(".", "_");
    const zipName = `v${underscore}.zip`;
    const xpiName = `v${underscore}.xpi`;

    const assetNames = new Set((release.assets || []).map((a) => String(a?.name || "")));
    if (assetNames.has(zipName) && !assetNames.has(xpiName)) {
      pending.push({ tagName, version, xpiName });
    }
  }
  return pending;
}

/**
 * AMO バージョン一覧から指定バージョンの承認・署名済み unlisted XPI 情報を取得する
 * @param {Array<Record<string, any>>} amoVersions
 * @param {string} targetVersion
 * @returns {{ approved: boolean, status: string, url: string }}
 */
export function findSignedAmoVersion(amoVersions, targetVersion) {
  const match = (amoVersions || []).find(
    (entry) => entry?.channel === "unlisted" && entry?.version === targetVersion,
  );
  if (!match) {
    return { approved: false, status: "not_found", url: "" };
  }
  const status = String(match.file?.status || "unknown");
  const url = String(match.file?.url || "");
  const approved = status === "public" && url.toLowerCase().endsWith(".xpi");
  return { approved, status, url };
}

/**
 * ZIP/XPI のマジックバイト (PK) を検証する
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isValidZipArchiveBytes(bytes) {
  return Boolean(bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b);
}

async function runGhJson(args) {
  const cmd = new Deno.Command("gh", { args });
  const out = await cmd.output();
  if (!out.success) {
    const stderr = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`gh ${args.join(" ")} failed: ${stderr}`);
  }
  return JSON.parse(new TextDecoder().decode(out.stdout));
}

async function defaultUploadReleaseAsset(tagName, filePath, repo) {
  const args = ["release", "upload", tagName, filePath, "--clobber"];
  if (repo) {
    args.push("-R", repo);
  }
  const cmd = new Deno.Command("gh", { args });
  const out = await cmd.output();
  if (!out.success) {
    const stderr = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`gh release upload failed: ${stderr}`);
  }
}

/**
 * 未回収の署名済み XPI を確認し、承認済みであればダウンロードして GitHub Release へ添付する
 * @param {{
 *   repo: string,
 *   addonId: string,
 *   amoIssuer: string,
 *   amoSecret: string,
 *   fetchImpl?: typeof fetch,
 *   listReleases?: () => Promise<Array<Record<string, any>>>,
 *   uploadAsset?: (tagName: string, filePath: string, repo: string) => Promise<void>,
 *   makeTempDir?: (options?: Deno.MakeTempOptions) => Promise<string>,
 *   writeFile?: (path: string, data: Uint8Array) => Promise<void>,
 *   removePath?: (path: string, options?: Deno.RemoveOptions) => Promise<void>,
 *   logger?: { log: (...args: unknown[]) => void }
 * }} options
 */
export async function collectSignedXpis(options) {
  const {
    repo,
    addonId,
    amoIssuer,
    amoSecret,
    fetchImpl = globalThis.fetch.bind(globalThis),
    listReleases = () => runGhJson(["api", `repos/${repo}/releases?per_page=20`]),
    uploadAsset = defaultUploadReleaseAsset,
    makeTempDir = (opts) => Deno.makeTempDir(opts),
    writeFile = (path, data) => Deno.writeFile(path, data),
    removePath = (path, opts) => Deno.remove(path, opts),
    logger = console,
  } = options;

  const releases = await listReleases();
  const pending = findPendingXpiReleases(releases);
  if (pending.length === 0) {
    logger.log("[collect-xpi] No releases missing .xpi assets.");
    return { checked: 0, uploaded: [], statuses: [] };
  }

  if (!amoIssuer || !amoSecret) {
    logger.log("[collect-xpi] AMO_JWT_ISSUER / AMO_JWT_SECRET are not configured; skipping.");
    return { checked: pending.length, uploaded: [], statuses: [] };
  }

  const listJwt = await createAmoJwt(amoIssuer, amoSecret);
  const versionsUrl = `${AMO_API_BASE}/addons/addon/${
    encodeURIComponent(addonId)
  }/versions/?filter=all_with_unlisted`;
  const res = await fetchImpl(versionsUrl, {
    headers: { Authorization: `JWT ${listJwt}` },
  });
  if (!res.ok) {
    throw new Error(`AMO versions API failed: HTTP ${res.status}`);
  }
  const payload = await res.json();
  const amoVersions = Array.isArray(payload?.results) ? payload.results : [];

  const uploaded = [];
  const statuses = [];
  for (const item of pending) {
    const state = findSignedAmoVersion(amoVersions, item.version);
    statuses.push({ ...item, ...state });
    if (!state.approved) {
      logger.log(
        `[collect-xpi] ${item.tagName} (${item.version}) is not approved yet (status: ${state.status}).`,
      );
      continue;
    }

    const dlJwt = await createAmoJwt(amoIssuer, amoSecret);
    const dlRes = await fetchImpl(state.url, {
      headers: { Authorization: `JWT ${dlJwt}` },
    });
    if (!dlRes.ok) {
      throw new Error(`Failed to download signed XPI for ${item.tagName}: HTTP ${dlRes.status}`);
    }
    const bytes = new Uint8Array(await dlRes.arrayBuffer());
    if (!isValidZipArchiveBytes(bytes)) {
      throw new Error(`Downloaded file for ${item.tagName} is not a valid XPI/ZIP archive.`);
    }

    const tmpDir = await makeTempDir({ prefix: "collect-xpi-" });
    try {
      const outPath = `${tmpDir}/${item.xpiName}`;
      await writeFile(outPath, bytes);
      await uploadAsset(item.tagName, outPath, repo);
      logger.log(
        `[collect-xpi] Uploaded ${item.xpiName} (${bytes.length} bytes) to ${item.tagName}.`,
      );
      uploaded.push(item.xpiName);
    } finally {
      await removePath(tmpDir, { recursive: true }).catch(() => {});
    }
  }

  return { checked: pending.length, uploaded, statuses };
}

async function loadDotEnvFallback() {
  try {
    const text = await Deno.readTextFile(".env");
    const env = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const idx = trimmed.indexOf("=");
      env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    }
    return env;
  } catch {
    return {};
  }
}

if (import.meta.main) {
  const manifest = JSON.parse(await Deno.readTextFile("source_code/manifest.json"));
  const addonId = manifest?.browser_specific_settings?.gecko?.id;
  if (!addonId) {
    throw new Error("Missing browser_specific_settings.gecko.id in source_code/manifest.json");
  }

  const dotEnv = await loadDotEnvFallback();
  const amoIssuer = Deno.env.get("AMO_JWT_ISSUER") || dotEnv.AMO_JWT_ISSUER || "";
  const amoSecret = Deno.env.get("AMO_JWT_SECRET") || dotEnv.AMO_JWT_SECRET || "";
  let repo = Deno.env.get("GITHUB_REPOSITORY") || "";
  if (!repo) {
    const cmd = new Deno.Command("git", { args: ["remote", "get-url", "origin"] });
    const out = await cmd.output();
    if (out.success) {
      const remoteUrl = new TextDecoder().decode(out.stdout).trim();
      const match = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
      if (match?.[1]) repo = match[1];
    }
  }
  if (!repo) {
    throw new Error("Could not determine GitHub repository (set GITHUB_REPOSITORY).");
  }

  await collectSignedXpis({ repo, addonId, amoIssuer, amoSecret });
}
