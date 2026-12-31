import { parse, type Node } from "acorn";
import { simple } from "acorn-walk";
import { transform, type Transform } from "sucrase";
import { endingOf } from "./files.ts";

/** A mistake in the code, with the place it's at. */
export class Mistake extends Error {
  readonly path: string;
  readonly line: number;
  /** Counts from 1. */
  readonly column: number;
  constructor(message: string, path: string, line: number, column = 1) {
    super(message);
    this.name = "SyntaxError";
    this.path = path;
    this.line = line;
    this.column = column;
  }
}

type Compiled = { code: string; imports: string[] };

/**
 * Turns TypeScript and JSX into JavaScript. Every line stays on its own line, so an
 * error's line number is right without a source map.
 */
export function compile(path: string, source: string, how: { modules: "keep" | "require"; guard: boolean; await?: boolean }): Compiled {
  const ending = endingOf(path);
  const transforms: Transform[] = [];
  if (/^([cm]?ts|tsx)$/.test(ending)) transforms.push("typescript");
  if (/^[jt]sx$/.test(ending)) transforms.push("jsx");
  if (how.modules === "require") transforms.push("imports");
  let code = source;
  if (transforms.length) {
    try {
      code = transform(source, {
        transforms, filePath: path, disableESTransforms: true, production: true, jsxRuntime: "automatic", keepUnusedImports: false,
      }).code;
    } catch (error) {
      throw mistake(error, path, source);
    }
  }
  let tree: Node;
  try {
    tree = parse(code, {
      ecmaVersion: "latest", sourceType: how.modules === "keep" ? "module" : "script", locations: true,
      allowAwaitOutsideFunction: how.await ?? how.modules === "keep", allowReturnOutsideFunction: how.modules === "require", allowHashBang: true,
    });
  } catch (error) {
    throw mistake(error, path, source);
  }
  const imports = new Set<string>();
  const add: [number, string][] = [];
  const guard = (node: Node) => {
    const { body } = node as unknown as { body: Node };
    if (body.type === "BlockStatement") add.push([body.start + 1, "__turn();"]);
    else add.push([body.start, "{__turn();"], [body.end, "}"]);
  };
  const link = (node: Node) => {
    const { source: from } = node as unknown as { source: { value?: unknown } | null };
    if (typeof from?.value === "string") imports.add(from.value);
  };
  simple(tree, {
    ...(how.guard ? { WhileStatement: guard, DoWhileStatement: guard, ForStatement: guard, ForInStatement: guard, ForOfStatement: guard } : {}),
    ImportDeclaration: link, ExportNamedDeclaration: link, ExportAllDeclaration: link, ImportExpression: link,
    CallExpression(node) {
      const { callee, arguments: args } = node;
      const first = args[0];
      if (callee.type === "Identifier" && callee.name === "require" && first?.type === "Literal" && typeof first.value === "string") imports.add(first.value);
    },
  });
  // Later places first, so that earlier ones don't move. At the same place, an inner "}" goes before an outer one.
  add.sort((a, b) => b[0] - a[0]);
  for (const [at, text] of add) code = code.slice(0, at) + text + code.slice(at);
  return { code: code.replace(/^#!/, "//"), imports: [...imports] };
}

function mistake(error: unknown, path: string, source: string): Mistake {
  const { message, loc } = error as Error & { loc?: { line: number; column: number } };
  const line = loc?.line ?? 1;
  const column = (loc?.column ?? 0) + 1;
  let text = message.replace(/^Error transforming .*?: /, "").replace(/\s*\(\d+:\d+\)$/, "");
  if (text === "Unexpected token") {
    // The parser doesn't say which one, or that something above is still open.
    const rest = source.split("\n").slice(line - 1).join("\n").slice(column - 1);
    const word = /^\s*([\w$]+|\S)/.exec(rest)?.[1];
    text = word ? `${word} isn't expected here` : "The file ends, but something in it is still open";
  }
  return new Mistake(text, path, line, column);
}
