// node scripts/dev/mobile-input-inventory.mjs [--json]
// 페이지의 JSX에서 쓰는 컴포넌트만 따라간다. 조건부·권한별 분기는 후보에 포함하며,
// 실행 시 전달되는 props, 동적 import, 포털·슬롯으로 바뀌는 위치는 별도 화면 확인이 필요하다.
import ts from "typescript";
import { relative } from "node:path";

const files = ts.sys.readDirectory("src", [".tsx"], ["**/__tests__/**"]);
const pages = files.filter(p => /^src\/app\/(mobile|auth\/login|onboarding)\/(.*\/)?page\.tsx$/.test(p));
const program = ts.createProgram(files, {
  noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler, paths: { "@/*": ["./src/*"] },
});
const checker = program.getTypeChecker();
function declaration(symbol) {
  if (!symbol) return;
  return (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
}
function attribute(node, key) {
  const prop = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.text === key);
  if (!prop) return;
  const value = prop.initializer;
  if (!value) return "true";
  if (ts.isStringLiteral(value)) return value.text;
  return value.expression?.getText().replace(/^["']|["']$/g, "") ?? "?";
}
// 비밀번호 보기처럼 한 입력의 type이 바뀌는 경우에도 같은 칸은 한 번만 센다.
function literalTypes(expr) {
  if (!expr) return [];
  if (ts.isStringLiteralLike(expr)) return [expr.text];
  if (ts.isParenthesizedExpression(expr)) return literalTypes(expr.expression);
  if (ts.isConditionalExpression(expr)) return [...literalTypes(expr.whenTrue), ...literalTypes(expr.whenFalse)];
  return [];
}
function inputKind(tag) {
  const type = tag.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.text === "type");
  if (!type) return "text";
  const init = type.initializer;
  const types = literalTypes(init && ts.isJsxExpression(init) ? init.expression : init);
  if (types.includes("password")) return "password";
  return types.find(value => /^(text|search|number|tel|email|url)$/.test(value));
}
function inventory(file) {
  const fields = new Map();
  const seen = [new Set(), new Set()];
  const route = "/" + file.slice("src/app/".length, -"/page.tsx".length);
  function visit(node, sheet) {
    if (!node || seen[Number(sheet)].has(node)) return;
    seen[Number(sheet)].add(node);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isJsxElement(node) ? node.openingElement : node;
      const name = tag.tagName.getText();
      const target = declaration(checker.getSymbolAtLocation(tag.tagName));
      const source = target?.getSourceFile().fileName;
      const inSheet = sheet || !!source?.endsWith("/shell/bottom-sheet.tsx");
      // 셸 자체 입력은 경로마다 다시 집계하지 않고, 각 페이지가 넣은 children은 확인한다.
      if (source?.endsWith(".tsx") && !source.endsWith("/shell/mobile-shell.tsx")) visit(target, inSheet);
      const editable = attribute(tag, "contentEditable");
      const kind = name === "textarea" ? name
        : name === "input" ? inputKind(tag)
        : editable && editable !== "false" ? "contentEditable" : null;
      if (kind && !["readOnly", "disabled", "hidden"].some(k => attribute(tag, k) === "true")
          && attribute(tag, "inputMode") !== "none") {
        const src = tag.getSourceFile();
        const start = tag.getStart();
        fields.set([src.fileName,start,sheet].join(":"), {
          source: relative(process.cwd(),src.fileName), line: src.getLineAndCharacterOfPosition(start).line + 1,
          kind, container: sheet ? "sheet" : "page",
        });
      }
      ts.forEachChild(node, child => visit(child, inSheet));
      return;
    }
    ts.forEachChild(node, child => visit(child, sheet));
  }
  const page = program.getSourceFile(file);
  const entry = checker.getExportsOfModule(checker.getSymbolAtLocation(page)).find(symbol => symbol.name === "default");
  const component = declaration(entry);
  if (!component) throw Error("페이지 진입점 확인 필요 " + route);
  visit(component, false);
  const inputs = [...fields.values()];
  const containers = new Set(inputs.map(f => f.container));
  return { route, group: containers.size === 2 ? "both" : inputs[0]?.container ?? "none", inputs };
}
const results = pages.sort().map(inventory);
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const mobile = results.filter(r => r.route.startsWith("/mobile"));
  console.log("모바일 경로", mobile.length);
  for (const group of ["page","sheet","both","none"]) {
    const rows = mobile.filter(r => r.group === group);
    console.log(group, rows.length, rows.map(r => r.route).join(" "));
  }
  for (const row of results.filter(r=>!mobile.includes(r))) console.log(row.route,row.group,row.inputs.length);
}
