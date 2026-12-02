// 운영 의존성(package.json `dependencies`)의 이름 · 버전 · 라이선스 · 저장소 · 라이선스 전문을
// node_modules 에서 읽어 src/lib/legal/open-source-licenses.json 으로 쓴다. (`npm run licenses:generate`)
// 의존성을 추가 · 변경하면 다시 돌려 결과를 같이 커밋한다 — 단위 테스트가 어긋남을 잡는다.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "src/lib/legal/open-source-licenses.json");

function normalizeRepo(repository, homepage) {
  let url = typeof repository === "string" ? repository : repository?.url;
  if (url) {
    if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
    url = url
      .replace(/^git\+/, "")
      .replace(/^git:\/\//, "https://")
      .replace(/^ssh:\/\/git@/, "https://")
      .replace(/^git@github\.com:/, "https://github.com/")
      .replace(/\.git$/, "");
    if (/^https?:\/\//.test(url)) return url;
  }
  return homepage ?? null;
}

function readLicenseText(dir) {
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(f));
  return file ? readFileSync(path.join(dir, file), "utf8").trim() : null;
}

function licenseOf(p) {
  if (typeof p.license === "string") return p.license;
  if (p.license?.type) return p.license.type;
  if (Array.isArray(p.licenses)) return p.licenses.map((l) => l.type).join(" OR ");
  return "UNKNOWN";
}

const packages = Object.keys(pkg.dependencies)
  .sort((a, b) => a.localeCompare(b, "en"))
  .map((name) => {
    const dir = path.join(root, "node_modules", name);
    if (!existsSync(path.join(dir, "package.json"))) {
      throw new Error(`${name} 이(가) node_modules 에 없다 — npm install 후 다시 실행.`);
    }
    const p = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    const license = licenseOf(p);
    return {
      name,
      version: p.version,
      license,
      repository: normalizeRepo(p.repository, p.homepage),
      lgpl: /LGPL/i.test(license),
      licenseText: readLicenseText(dir),
    };
  });

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ packages }, null, 2)}\n`);
console.log(`${packages.length} packages -> ${path.relative(root, out)}`);
