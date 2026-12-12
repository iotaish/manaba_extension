import assert from "node:assert/strict";
import "../source_code/content/news_reader.js";

const { ManabaNewsReader } = globalThis.ManabaExt;

async function loadConfig() {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  return JSON.parse(configText);
}

function makeEl(
  {
    tagName = "DIV",
    textContent = "",
    dataset = {},
    attrs = {},
    querySelector = null,
    querySelectorAll = null,
    closest = null,
  } = {},
) {
  const listeners = new Map();
  return {
    tagName,
    textContent,
    title: "",
    disabled: false,
    src: attrs.src || "",
    alt: attrs.alt || "",
    dataset: { ...dataset },
    listeners,
    children: [],
    parentElement: null,
    removed: false,
    get firstChild() {
      return this.children[0] || null;
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    setAttribute(name, value) {
      attrs[name] = value;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name);
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    async dispatchEvent(event) {
      const list = listeners.get(event.type) || [];
      for (const fn of list) {
        await fn(event);
      }
    },
    appendChild(child) {
      this.children.push(child);
      child.parentElement = this;
      return child;
    },
    insertBefore(child, ref) {
      const idx = this.children.indexOf(ref);
      if (idx === -1) {
        this.children.push(child);
      } else {
        this.children.splice(idx, 0, child);
      }
      child.parentElement = this;
      return child;
    },
    querySelector: querySelector || (() => null),
    querySelectorAll: querySelectorAll || (() => []),
    closest: closest || (() => null),
    remove() {
      this.removed = true;
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx !== -1) this.parentElement.children.splice(idx, 1);
      }
    },
  };
}

function makeAnchor(href, textContent = "") {
  const fullHref = href.startsWith("http") ? href : `https://cit.manaba.jp/ct/${href}`;
  const el = makeEl({
    tagName: "A",
    textContent,
    attrs: { href },
  });
  el.href = fullHref;
  return el;
}

function makeButtonFactoryDoc(extraHandlers = {}) {
  const buttons = [];
  const doc = {
    body: makeEl({ tagName: "BODY" }),
    createElement(tag) {
      const el = makeEl({ tagName: tag.toUpperCase() });
      if (tag.toLowerCase() === "button") {
        buttons.push(el);
      }
      return el;
    },
    querySelector: extraHandlers.querySelector || (() => null),
    querySelectorAll: extraHandlers.querySelectorAll ||
      ((sel) => {
        if (sel === '[data-manaba-ext-action="news-mark-read"]') {
          return buttons.filter((b) => !b.removed);
        }
        return [];
      }),
  };
  return { doc, buttons };
}

Deno.test("ManabaNewsReader.extractUnreadNewsUrls: .unread セル内の対象コースニュースのみ重複なく抽出する", () => {
  const html = `
    <table class="stdlist">
      <tr class="row1">
        <td class="newstext  unread "><a href="course_986454_news_1949023">未読1</a></td>
      </tr>
      <tr class="row0">
        <td class="newstext  unread "><a href="course_986454_news_1949023">重複</a></td>
      </tr>
      <tr class="row1">
        <td class="newstext "><a href="course_986454_news_1857267">既読</a></td>
      </tr>
      <tr class="row0">
        <td class="newstext  unread "><a href="course_140294_news_1871654">他コース</a></td>
      </tr>
      <tr class="row1">
        <th class=" unread "><a href="course_986454_news_1948993">未読2</a></th>
      </tr>
    </table>
  `;
  const urls = ManabaNewsReader.extractUnreadNewsUrls(
    html,
    "https://cit.manaba.jp/ct/course_986454_news",
    "986454",
  );
  assert.deepEqual(urls, [
    "https://cit.manaba.jp/ct/course_986454_news_1949023",
    "https://cit.manaba.jp/ct/course_986454_news_1948993",
  ]);
});

Deno.test("ManabaNewsReader.extractNextNewsPageUrls: start=1 の件数切替を除外し start > 1 を pagelen=50 で抽出する", () => {
  const html = `
    <div class="navigator">
      <a href="course_986454_news?start=1&amp;pagelen=5">5</a>
      <a href="course_986454_news?start=1&amp;pagelen=20">20</a>
      <a href="course_986454_news?start=51&amp;pagelen=50">2</a>
      <a href="course_986454_news?start=101&amp;pagelen=20">3</a>
      <a href="course_140294_news?start=51&amp;pagelen=50">他コース</a>
    </div>
  `;
  const urls = ManabaNewsReader.extractNextNewsPageUrls(
    html,
    "https://cit.manaba.jp/ct/course_986454_news?start=1&pagelen=50",
    "986454",
  );
  assert.deepEqual(urls, [
    "https://cit.manaba.jp/ct/course_986454_news?start=51&pagelen=50",
    "https://cit.manaba.jp/ct/course_986454_news?start=101&pagelen=50",
  ]);
});

Deno.test("ManabaNewsReader.extractCourseIdFromNewsIcon: ホームの td / tr からコース ID を解決する", () => {
  const courseAnchor = makeAnchor("course_986454", "教職課程");
  const row = makeEl({
    tagName: "TR",
    querySelectorAll: (sel) => (sel === "a[href]" ? [courseAnchor] : []),
  });
  const emptyCell = makeEl({ tagName: "TD" });
  const img = makeEl({
    tagName: "IMG",
    attrs: { src: "/icon_coursenews_on.png" },
    closest: (sel) => (sel === "td" ? emptyCell : sel === "tr" ? row : null),
  });
  assert.equal(ManabaNewsReader.extractCourseIdFromNewsIcon(img), "986454");
});

Deno.test("ManabaNewsReader.markCourseNewsRead: 複数ページの未読ニュースを巡回して DOM とホームアイコンを既読化する", async () => {
  const config = await loadConfig();
  const readSet = new Set();
  const fetchOptionsSeen = [];

  const unreadCell = makeEl({ tagName: "TD" });
  const unreadAnchor = makeAnchor("course_986454_news_1949023", "教員採用選考説明会");
  unreadAnchor.closest = (sel) => (sel === ".unread" ? unreadCell : null);

  const otherCell = makeEl({ tagName: "TD" });
  const otherAnchor = makeAnchor("course_140294_news_1871654", "他コース");
  otherAnchor.closest = (sel) => (sel === ".unread" ? otherCell : null);

  const homeNewsIcon = makeEl({
    tagName: "IMG",
    attrs: {
      src: "/icon_coursenews_on.png",
      alt: "未読のニュースがあります。",
      title: "未読のニュースがあります。",
    },
    closest: (sel) =>
      sel === "td"
        ? makeEl({
          tagName: "TD",
          querySelectorAll: (s) => (s === "a[href]" ? [makeAnchor("course_986454")] : []),
        })
        : null,
  });

  const { doc } = makeButtonFactoryDoc({
    querySelectorAll: (sel) => {
      if (sel === '.unread a[href*="_news_"]') return [unreadAnchor, otherAnchor];
      if (sel === "img") return [homeNewsIcon];
      return [];
    },
  });

  const reader = new ManabaNewsReader(config, null, {
    documentRef: doc,
    locationRef: { href: "https://cit.manaba.jp/ct/course_986454_news" },
    fetchImpl: (url, init) => {
      fetchOptionsSeen.push(init);
      if (url.endsWith("course_986454_news?start=1&pagelen=50")) {
        const row1 = readSet.has("1949023")
          ? '<td class="newstext"><a href="course_986454_news_1949023">1</a></td>'
          : '<td class="newstext unread"><a href="course_986454_news_1949023">1</a></td>';
        return Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(`
              <table><tr>${row1}</tr></table>
              <a href="course_986454_news?start=51&amp;pagelen=50">次へ</a>
            `),
        });
      }
      if (url.endsWith("course_986454_news?start=51&pagelen=50")) {
        const row2 = readSet.has("1948993")
          ? '<td class="newstext"><a href="course_986454_news_1948993">2</a></td>'
          : '<td class="newstext unread"><a href="course_986454_news_1948993">2</a></td>';
        return Promise.resolve({
          ok: true,
          text: () => Promise.resolve(`<table><tr>${row2}</tr></table>`),
        });
      }
      if (url.endsWith("course_986454_news_1949023")) {
        readSet.add("1949023");
        return Promise.resolve({ ok: true, text: () => Promise.resolve("<div>detail 1</div>") });
      }
      if (url.endsWith("course_986454_news_1948993")) {
        readSet.add("1948993");
        return Promise.resolve({ ok: true, text: () => Promise.resolve("<div>detail 2</div>") });
      }
      return Promise.resolve({ ok: false, text: () => Promise.resolve("") });
    },
    requestDelayMs: 0,
  });

  const result = await reader.markCourseNewsRead("986454");
  assert.deepEqual(result, { total: 2, succeeded: 2, failed: 0 });
  assert.ok(fetchOptionsSeen.every((opt) => opt?.cache === "no-store"));
  assert.equal(unreadCell.dataset.manabaExtNewsRead, "true");
  assert.equal(otherCell.dataset.manabaExtNewsRead, undefined);
  assert.equal(homeNewsIcon.getAttribute("src"), "/icon_coursenews_off.png");
  assert.equal(homeNewsIcon.alt, "");
  assert.equal(homeNewsIcon.title, "");
});

Deno.test("ManabaNewsReader: 一覧スキャン失敗や停滞時は無限ループせず失敗扱いとして DOM を維持する", async () => {
  const config = await loadConfig();
  const unreadCell = makeEl({ tagName: "TD" });
  const unreadAnchor = makeAnchor("course_986454_news_1949023", "未読");
  unreadAnchor.closest = (sel) => (sel === ".unread" ? unreadCell : null);

  const { doc } = makeButtonFactoryDoc({
    querySelectorAll: (sel) => {
      if (sel === '.unread a[href*="_news_"]') return [unreadAnchor];
      return [];
    },
  });

  let detailHits = 0;
  const reader = new ManabaNewsReader(config, null, {
    documentRef: doc,
    locationRef: { href: "https://cit.manaba.jp/ct/course_986454_news" },
    fetchImpl: (url) => {
      if (url.includes("_news_1949023")) {
        detailHits += 1;
        return Promise.resolve({
          ok: true,
          text: () => Promise.resolve("<div>still unread</div>"),
        });
      }
      return Promise.resolve({
        ok: true,
        text: () =>
          Promise.resolve(
            '<table><tr><td class="newstext unread"><a href="course_986454_news_1949023">1</a></td></tr></table>',
          ),
      });
    },
    requestDelayMs: 0,
  });

  const result = await reader.markCourseNewsRead("986454");
  assert.deepEqual(result, { total: 1, succeeded: 0, failed: 1 });
  assert.equal(detailHits, 1);
  assert.equal(unreadCell.dataset.manabaExtNewsRead, undefined);
});

Deno.test("ManabaNewsReader: コースニュース一覧画面でのボタン注入・確認・トースト・無効化削除", async () => {
  const config = await loadConfig();
  const h1 = makeEl({ tagName: "H1", textContent: "コースニュース一覧" });
  const unreadCell = makeEl({ tagName: "TD" });
  const unreadAnchor = makeAnchor("course_986454_news_1949023", "ニュース1");
  unreadAnchor.closest = (sel) => (sel === ".unread" ? unreadCell : null);

  let buttonsRef = [];
  const { doc, buttons } = makeButtonFactoryDoc({
    querySelector: (sel) => {
      if (sel === '.unread a[href*="_news_"]') return unreadAnchor;
      if (sel === "h1") return h1;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes("_news_")) {
        return unreadCell.dataset.manabaExtNewsRead === "true" ? [] : [unreadAnchor];
      }
      if (sel === '[data-manaba-ext-action="news-mark-read"]') {
        return buttonsRef.filter((b) => !b.removed);
      }
      return [];
    },
  });
  buttonsRef = buttons;

  const confirmCalls = [];
  const toastCalls = [];
  const mockUi = {
    confirmAction(title, message) {
      confirmCalls.push({ title, message });
      return Promise.resolve(true);
    },
    showFormattedToast(tpl, vars, tone) {
      toastCalls.push({ tpl, vars, tone });
    },
  };

  let read = false;
  const reader = new ManabaNewsReader(config, mockUi, {
    documentRef: doc,
    locationRef: { href: "https://cit.manaba.jp/ct/course_986454_news" },
    fetchImpl: (url) => {
      if (url.includes("_news_1949023")) {
        read = true;
        return Promise.resolve({ ok: true, text: () => Promise.resolve("<div>done</div>") });
      }
      return Promise.resolve({
        ok: true,
        text: () =>
          Promise.resolve(
            read
              ? "<div>all read</div>"
              : '<table><tr><td class="newstext unread"><a href="course_986454_news_1949023">1</a></td></tr></table>',
          ),
      });
    },
    requestDelayMs: 0,
  });

  reader.init({ newsBulkReadEnabled: true });
  assert.equal(h1.children.length, 1);
  const injectedBtn = h1.children[0];
  assert.equal(injectedBtn.dataset.manabaExtAction, "news-mark-read");
  assert.equal(injectedBtn.dataset.manabaExtCourseId, "986454");

  await injectedBtn.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(confirmCalls.length, 1);
  assert.equal(toastCalls.length, 1);
  assert.deepEqual(toastCalls[0].vars, { count: 1 });
  assert.equal(injectedBtn.removed, true);
  assert.equal(unreadCell.dataset.manabaExtNewsRead, "true");

  const dummyBtn = makeEl({ tagName: "BUTTON", dataset: { manabaExtAction: "news-mark-read" } });
  h1.appendChild(dummyBtn);
  buttonsRef.push(dummyBtn);
  reader.updateSettings({ newsBulkReadEnabled: false });
  assert.equal(dummyBtn.removed, true);
});

Deno.test("ManabaNewsReader: ホーム画面・コースTOP画面でのボタン注入と一括既読化", async () => {
  const config = await loadConfig();
  const courseLink = makeAnchor("course_986454", "教職課程");
  const cell = makeEl({
    tagName: "TD",
    querySelectorAll: (sel) => (sel === "a[href]" ? [courseLink] : []),
  });
  const iconImg = makeEl({
    tagName: "IMG",
    attrs: { src: "/icon_coursenews_on.png" },
    closest: (sel) => (sel === "td" ? cell : null),
  });
  const headerH2 = makeEl({ tagName: "H2", textContent: "コース一覧" });

  let buttonsRef = [];
  const { doc, buttons } = makeButtonFactoryDoc({
    querySelector: (sel) => (sel === ".my-infolist-header h2" ? headerH2 : null),
    querySelectorAll: (sel) => {
      if (sel === "img") return [iconImg];
      if (sel === '[data-manaba-ext-action="news-mark-read"]') {
        return buttonsRef.filter((b) => !b.removed);
      }
      return [];
    },
  });
  buttonsRef = buttons;

  const confirmMessages = [];
  const toastCalls = [];
  const mockUi = {
    confirmAction(_title, message) {
      confirmMessages.push(message);
      return Promise.resolve(true);
    },
    showFormattedToast(tpl, vars, tone) {
      toastCalls.push({ tpl, vars, tone });
    },
  };

  let read = false;
  const reader = new ManabaNewsReader(config, mockUi, {
    documentRef: doc,
    locationRef: { href: "https://cit.manaba.jp/ct/home" },
    fetchImpl: (url) => {
      if (url.includes("_news_1949023")) {
        read = true;
        return Promise.resolve({ ok: true, text: () => Promise.resolve("<div>done</div>") });
      }
      return Promise.resolve({
        ok: true,
        text: () =>
          Promise.resolve(
            read
              ? "<div>no unread</div>"
              : '<table><tr><td class="newstext unread"><a href="course_986454_news_1949023">1</a></td></tr></table>',
          ),
      });
    },
    requestDelayMs: 0,
  });

  reader.init({ newsBulkReadEnabled: true });
  assert.equal(headerH2.children.length, 1);
  const homeBtn = headerH2.children[0];
  assert.equal(homeBtn.dataset.manabaExtScope, "home");

  await homeBtn.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(confirmMessages.length, 1);
  assert.match(confirmMessages[0], /1 コース/);
  assert.equal(toastCalls.length, 1);
  assert.deepEqual(toastCalls[0].vars, { count: 1 });
  assert.equal(iconImg.getAttribute("src"), "/icon_coursenews_off.png");
  assert.equal(homeBtn.removed, true);

  // コースTOP画面 (.groupnewslist + .showmore) のテスト
  const courseUnreadCell = makeEl({ tagName: "TH" });
  const courseUnreadAnchor = makeAnchor("course_986454_news_1949023", "ニュース");
  courseUnreadAnchor.closest = (sel) => (sel === ".unread" ? courseUnreadCell : null);
  const showmore = makeEl({ tagName: "DIV" });
  const cardBody = makeEl({
    tagName: "DIV",
    querySelector: (sel) => (sel === ".showmore" ? showmore : null),
  });
  const groupNewsList = makeEl({
    tagName: "DIV",
    querySelector: (sel) => (sel.includes("_news_") ? courseUnreadAnchor : null),
    closest: (sel) => (sel === ".info-list-card-body" ? cardBody : null),
  });
  const { doc: courseDoc } = makeButtonFactoryDoc({
    querySelector: (sel) => (sel === ".groupnewslist" ? groupNewsList : null),
  });
  const courseReader = new ManabaNewsReader(config, mockUi, {
    documentRef: courseDoc,
    locationRef: { href: "https://cit.manaba.jp/ct/course_986454" },
    requestDelayMs: 0,
  });
  courseReader.init({ newsBulkReadEnabled: true });
  assert.equal(showmore.children.length, 1);
  assert.equal(showmore.children[0].textContent, config.ui.newsBulkReadButtonShortLabel);
});
