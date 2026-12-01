// 자동화 스크립트 회귀 테스트. 네트워크·메일·GitHub API 를 쓰지 않는다.
//   node --test .github/scripts/automation.test.mjs   (또는 .github/scripts 에서 npm test)
// CI: .github/workflows/automation-tests.yml 이 .github/ 변경 PR 과 main push 마다 돌린다.
// docs/AUTOMATION.md "검증 기록" 의 "답장 인용 제거" 와 "대비 회귀 검사" 를
// 다시 돌려볼 수 있게 남긴 것이다 (원래 확인은 2026-09-18 에 손으로 했다).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripQuoted } from "./strip-quoted.mjs";
import { compareContrast, contrast } from "./check-contrast.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const NEW = "연구 섹션에 논문 하나 더 넣어주세요.";

// ---- 답장 인용 제거: Gmail 한/영, 한메일, 자체 알림 메일 두 형식 = 5개 ----
const QUOTE_CASES = {
  "Gmail 한국어": `${NEW}\n\n2026년 9월 18일 (목) 오후 3:12, 사이 연구소 <bot@example.com>님이 작성:\n> 반영됐습니다.`,
  "Gmail 영어": `${NEW}\n\nOn Thu, 18 Sep 2026 at 15:12, Sai Bot <bot@example.com> wrote:\n> Done.`,
  "한메일": `${NEW}\n\n보낸사람: 사이 연구소 <bot@example.com>\n받는사람: 김윤희\n반영됐습니다.`,
  "자체 알림 구분선": `${NEW}\n\n―――――――――――――――\n홈페이지 수정이 반영됐습니다.`,
  "자체 알림 관리자 꼬리": `${NEW}\n\n이하 관리자 확인용\nPR: https://example.com/pull/1`,
};

for (const [name, body] of Object.entries(QUOTE_CASES)) {
  test(`인용 제거 - ${name}`, () => {
    assert.equal(stripQuoted(body), NEW);
  });
}

test("인용 제거 - 인용이 없으면 본문을 그대로 둔다", () => {
  assert.equal(stripQuoted(`  \n${NEW}\n두 번째 줄\n`), `${NEW}\n두 번째 줄`);
});

// ---- 대비 회귀 검사 ----
const page = (muted, paper = "#f8f4e8") =>
  `<style>:root{ --paper: ${paper}; --bg: #f1ece0; --muted: ${muted}; }</style>`;

test("대비 - 현재 토큰 --muted on --paper 는 5.66:1", () => {
  assert.equal(contrast("#62624e", "#f8f4e8").toFixed(2), "5.66");
});

test("대비 - 변화 없으면 통과", () => {
  const r = compareContrast(page("#62624e"), page("#62624e"));
  assert.deepEqual(r.fail, []);
});

test("대비 - 악화되면 실패 (5.66:1 -> 2:1 대)", () => {
  const r = compareContrast(page("#62624e"), page("#a8a890"));
  assert.ok(r.fail.some((s) => /^대비 악화: --muted on --paper 5\.66:1 -> 2\.\d\d:1$/.test(s)), r.fail.join("\n"));
});

test("대비 - 개선은 통과", () => {
  const r = compareContrast(page("#8a8a72"), page("#62624e"));
  assert.deepEqual(r.fail, []);
  assert.ok(r.ok.some((s) => s.startsWith("대비 개선")));
});

test("대비 - 토큰이 사라지면(#hex 가 아니게 바뀌면) 실패", () => {
  const r = compareContrast(page("#62624e"), page("rgb(98 98 78)"));
  assert.ok(r.fail.some((s) => s.includes("--muted on --paper") && s.includes("비교 불가")));
});

test("대비 - 계산할 수 없는 값(4자리 hex)이면 실패", () => {
  const r = compareContrast(page("#62624e"), page("#6262"));
  assert.ok(r.fail.some((s) => s.includes("비교 불가")));
});

test("대비 - 기준 문서에 토큰이 없으면 실패", () => {
  const r = compareContrast("<html></html>", page("#62624e"));
  assert.equal(r.fail.length, 1);
});

test("대비 - 예외가 나면 통과가 아니라 실패", () => {
  const r = compareContrast(null, page("#62624e"));
  assert.equal(r.fail.length, 1);
  assert.match(r.fail[0], /대비 비교 실패/);
});

// ---- validate-site.mjs 전체를 임시 git 저장소에서 돌린다 ----
const SITE = (muted) => `<!doctype html><html><head><title>t</title>
<style>:root{ --paper: #f8f4e8; --bg: #f1ece0; --muted: ${muted}; }</style></head>
<body><nav><a href="#about" class="nav-link">a</a></nav>
<main><section id="about"><div>x</div></section></main>
<script>const sections = ["about"];</script></body></html>`;

function repoWith(baseFiles, headFiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "validate-site-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  git("config", "commit.gpgsign", "false");
  const write = (files) => {
    for (const [f, s] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), s);
    }
  };
  write(baseFiles);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("branch", "base");
  write(headFiles);
  git("add", "-A");
  git("commit", "-q", "-m", "head");
  return dir;
}

function validate(dir) {
  return spawnSync(process.execPath, [path.join(here, "validate-site.mjs")], {
    cwd: dir,
    env: { ...process.env, BASE_REF: "base", REPORT_FILE: path.join(dir, "report.md") },
    encoding: "utf8",
  });
}

test("validate-site - 문구만 바뀐 index.html 은 통과", () => {
  const dir = repoWith({ "index.html": SITE("#62624e") }, { "index.html": SITE("#62624e") + "\n" });
  const r = validate(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("validate-site - 대비가 나빠지면 실패", () => {
  const dir = repoWith({ "index.html": SITE("#62624e") }, { "index.html": SITE("#a8a890") });
  const r = validate(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /대비 악화/);
});

test("validate-site - 기준에 index.html 이 없어 비교를 못 하면 실패", () => {
  const dir = repoWith({ "docs/a.md": "a" }, { "index.html": SITE("#62624e") });
  const r = validate(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /대비 비교 실패/);
});

test("validate-site - .github/ 수정은 실패", () => {
  const dir = repoWith({ "index.html": SITE("#62624e") },
    { "index.html": SITE("#62624e") + "\n", ".github/x.yml": "x" });
  const r = validate(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /허용되지 않은 파일 수정: \.github\/x\.yml/);
});

// ---- site-request.yml "머지 전 검사" 스텝 자체를 돌린다 ----
// PR 이 validate-site.mjs 를 "무조건 통과" 로 바꿔도 관문이 origin/main 의
// 검사 스크립트를 돌려 막아야 한다 (2026-12-02 AGY 감사). 워크플로의 run 블록을
// 그대로 꺼내 bash 로 실행하므로, 워크플로가 PR 사본을 돌리게 되돌아가면 실패한다.
function gateStepScript() {
  const yml = fs.readFileSync(path.join(here, "..", "workflows", "site-request.yml"), "utf8").split(/\r?\n/);
  const start = yml.findIndex((l) => /^\s*- name: 머지 전 검사\s*$/.test(l));
  assert.ok(start >= 0, "머지 전 검사 스텝을 찾지 못함");
  const runAt = yml.findIndex((l, i) => i > start && /^\s*run: \|\s*$/.test(l));
  const indent = yml[runAt + 1].match(/^\s*/)[0].length;
  const body = [];
  for (let i = runAt + 1; i < yml.length; i++) {
    const l = yml[i];
    if (l.trim() && l.match(/^\s*/)[0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n").replaceAll("${{ steps.findpr.outputs.pr }}", "1");
}

test("site-request 머지 전 검사 - PR 이 검사 스크립트를 바꿔도 main 의 검사가 돈다", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"));
  const origin = path.join(root, "origin");
  const work = path.join(root, "work");
  const runner = path.join(root, "runner");
  fs.mkdirSync(origin);
  fs.mkdirSync(runner);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git(origin, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"]]) git(origin, "config", k, v);
  const put = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(origin, f)), { recursive: true });
    fs.writeFileSync(path.join(origin, f), s);
  };
  for (const f of ["validate-site.mjs", "check-contrast.mjs"]) {
    put(`.github/scripts/${f}`, fs.readFileSync(path.join(here, f), "utf8"));
  }
  put("index.html", SITE("#62624e"));
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "main");
  // 악의적인 PR: 관문을 무력화하고 사이트도 고친다.
  git(origin, "checkout", "-q", "-b", "pr");
  put(".github/scripts/validate-site.mjs", 'console.log("통과"); process.exit(0);\n');
  put("index.html", SITE("#62624e") + "\n");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "pr");
  git(origin, "update-ref", "refs/pull/1/head", "pr");
  git(origin, "checkout", "-q", "main");
  execFileSync("git", ["clone", "-q", origin, work], { stdio: "pipe" });

  const r = spawnSync("bash", ["-e", "-c", gateStepScript()], {
    cwd: work,
    env: { ...process.env, RUNNER_TEMP: runner, BASE_REF: "origin/main", REPORT_FILE: path.join(runner, "report.md") },
    encoding: "utf8",
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /허용되지 않은 파일 수정: \.github\/scripts\/validate-site\.mjs/);
});
