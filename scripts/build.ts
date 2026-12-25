// Builds the bookmarklet: compiles src/ with the pinned TypeScript compiler,
// joins the modules into one script with no imports, and writes dist/.
// Run with `npm run build`. dist/ is committed, and a test fails when it is stale.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import ts from "typescript";

const ROOT = new URL("..", import.meta.url);
const ENTRY = "index";
const IMPORT_LINE = /^import\s[^;]*;\n/gm;
const EXPORT_PREFIX = /^export\s+/gm;
const LOCAL_IMPORT = /^import\s[^;]*from "\.\/([\w-]+)";$/gm;
const REMOTE_LOADERS =
  /createElement\(\s*['"]script|importScripts|\bimport\s*\(|\beval\s*\(/;

/**
 * Compiles one module of src/ to JavaScript.
 * @param name - The file name without its extension.
 * @returns ES2022 code with comments and types removed. Runtime imports and exports are still in place.
 */
function compile(name: string): string {
  const source = readFileSync(new URL(`src/${name}.ts`, ROOT), "utf8");
  return ts.transpileModule(source, {
    fileName: `${name}.ts`,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
      removeComments: true,
    },
  }).outputText;
}

/**
 * Compiles the entry module and everything that it imports at run time.
 * @returns Module name to compiled code. A module comes after the modules that it imports, so that every top-level value exists before its first use.
 */
function compileInOrder(): Map<string, string> {
  const compiled = new Map<string, string>();
  const visiting = new Set<string>();
  const visit = (name: string): void => {
    if (compiled.has(name) || visiting.has(name)) return;
    visiting.add(name);
    const code = compile(name);
    for (const [, imported] of code.matchAll(LOCAL_IMPORT)) {
      if (imported !== undefined) visit(imported);
    }
    compiled.set(name, code);
  };
  visit(ENTRY);
  return compiled;
}

/**
 * Lists the names that a module declares at its top level.
 * @param name - The module name, for the parser.
 * @param code - The compiled code of the module.
 * @returns Function, class, and variable names.
 */
function topLevelNames(name: string, code: string): string[] {
  const file = ts.createSourceFile(`${name}.js`, code, ts.ScriptTarget.ES2022);
  return file.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(file),
      );
    }
    const named =
      ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement);
    return named && statement.name ? [statement.name.text] : [];
  });
}

/**
 * Stops the build when two modules declare the same top-level name.
 * The modules share one scope in the bookmarklet, where a second function of the same name silently replaces the first.
 * @param compiled - Module name to compiled code.
 */
function assertUniqueNames(compiled: Map<string, string>): void {
  const owner = new Map<string, string>();
  for (const [name, code] of compiled) {
    for (const declared of topLevelNames(name, code)) {
      const first = owner.get(declared);
      if (first !== undefined) {
        throw new Error(
          `${declared} is declared in both src/${first}.ts and src/${name}.ts`,
        );
      }
      owner.set(declared, name);
    }
  }
}

/**
 * Stops the build when a script does not parse, still has module syntax, or can load remote code.
 * @param label - The artifact name for the error message.
 * @param code - The script to check.
 */
function assertStandalone(label: string, code: string): void {
  new Script(code, { filename: label });
  if (/^\s*(import|export)\s/m.test(code)) {
    throw new Error(`${label} still contains module syntax`);
  }
  if (REMOTE_LOADERS.test(code)) {
    throw new Error(`${label} can load remote code`);
  }
}

/**
 * Reads a script as the parser does.
 * @param code - A script. Comments are not tokens, so they are left out.
 * @returns The text of each token in source order, and the kinds of all syntax nodes as one string, which names the parse tree.
 */
function parse(code: string): { tokens: string[]; tree: string } {
  const file = ts.createSourceFile(
    "bookmark.js",
    code,
    ts.ScriptTarget.ES2022,
    false,
    ts.ScriptKind.JS,
  );
  const tokens: string[] = [];
  const kinds: ts.SyntaxKind[] = [];
  const visit = (node: ts.Node): void => {
    kinds.push(node.kind);
    const children = node.getChildren(file);
    children.forEach(visit);
    if (!children.length && node.getWidth(file)) {
      tokens.push(node.getText(file));
    }
  };
  visit(file);
  return { tokens, tree: kinds.join() };
}

// Two words, two operators, or a number and a dot would read as another token when joined.
const MUST_STAY_APART = /[\w$\u0080-\uffff]{2}|[-+*/<>=!&|?.%^~]{2}|\d\./;

/**
 * Removes the whitespace that no parser needs. Each space or line break costs three bytes once percent-encoded.
 * @param code - The readable script. The compiler ends every statement with a semicolon, so no line break is needed.
 * @returns The same tokens with a space only where two tokens would join into another one.
 * @throws {Error} When the packed script does not parse to the same tokens and the same tree.
 */
function pack(code: string): string {
  const readable = parse(code);
  let packed = "";
  for (const token of readable.tokens) {
    const seam = packed.slice(-1) + token.slice(0, 1);
    packed += (MUST_STAY_APART.test(seam) ? " " : "") + token;
  }
  const reread = parse(packed);
  const same =
    reread.tree === readable.tree &&
    reread.tokens.join("\n") === readable.tokens.join("\n");
  if (!same) throw new Error("The packed script is not the readable script");
  return packed;
}

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const installPage = (bookmarklet: string): string => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Install Power Crunch</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 640px; margin: 48px auto; padding: 0 16px; background: #141519; color: #f1f1f1; }
  a.bookmark { display: inline-block; padding: 10px 18px; background: #ff640a; color: #000; font-weight: 700; border-radius: 4px; text-decoration: none; cursor: grab; }
  button { font: inherit; padding: 8px 14px; }
  textarea { width: 100%; height: 120px; }
</style>
<h1>Power Crunch</h1>
<p>Drag this link to your bookmarks bar. Then open crunchyroll.com, log in, and click the bookmark.</p>
<p><a class="bookmark" id="bookmark" href="${escapeHtml(bookmarklet)}">Power Crunch</a></p>
<p>If you cannot drag the link, copy the code and paste it as the URL of a new bookmark.</p>
<p><button id="copy" type="button">Copy bookmark code</button> <span id="copied" role="status"></span></p>
<textarea id="code" readonly></textarea>
<script>
  const code = document.getElementById('bookmark').href;
  document.getElementById('code').value = code;
  document.getElementById('bookmark').addEventListener('click', (event) => event.preventDefault());
  document.getElementById('copy').addEventListener('click', async () => {
    await navigator.clipboard.writeText(code);
    document.getElementById('copied').textContent = 'Copied.';
  });
</script>
</html>
`;

/**
 * Builds every file of dist/ in memory, from the sources on disk.
 * @returns Path below the repository root to file content. The bookmarklet is a `javascript:` URL that carries all of the code.
 */
export function renderArtifacts(): Record<string, string> {
  const compiled = compileInOrder();
  assertUniqueNames(compiled);
  const modules = [...compiled].map(([name, code]) => {
    const body = code.replace(IMPORT_LINE, "").replace(EXPORT_PREFIX, "");
    return `// ---- ${name} ----\n${body.trim()}\n`;
  });
  const readable = `(() => {\n'use strict';\n${modules.join("\n")}})();\n`;
  const packed = pack(readable);
  assertStandalone("dist/power-crunch.js", readable);
  assertStandalone("dist/bookmarklet.txt", packed);
  const bookmarklet = `javascript:${encodeURIComponent(packed)}`;
  return {
    "dist/power-crunch.js": readable,
    "dist/bookmarklet.txt": bookmarklet,
    "dist/install.html": installPage(bookmarklet),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(new URL("dist/", ROOT), { recursive: true });
  for (const [path, content] of Object.entries(renderArtifacts())) {
    writeFileSync(new URL(path, ROOT), content);
    console.log(`${path} ${String(Buffer.byteLength(content))} bytes`);
  }
}
