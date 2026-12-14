import fs from 'node:fs';
import path from 'node:path';
import type { Fault, Vec3Tuple } from './types';

export interface HardcodedWorldCoordHit {
  readonly line: number;
  readonly column: number;
  readonly axis: 'x' | 'y' | 'z' | 'xyz';
  readonly inferredCoordM: number | Vec3Tuple;
  readonly snippet: string;
  readonly reason: string;
}

export interface StyleSourceScanResult {
  readonly filePath: string;
  readonly pass: boolean;
  readonly hits: readonly HardcodedWorldCoordHit[];
  readonly inferredWorldPos: Vec3Tuple;
}

export interface StyleSourceInput {
  readonly filePath: string;
  readonly sourceText: string;
}

interface Token {
  readonly kind: 'ident' | 'number' | 'string' | 'punct';
  readonly text: string;
  readonly line: number;
  readonly column: number;
  readonly offset: number;
  readonly endOffset: number;
}

type Expr =
  | { readonly kind: 'ident'; readonly name: string; readonly tok: Token; readonly endOffset: number }
  | { readonly kind: 'number'; readonly value: number; readonly tok: Token; readonly endOffset: number }
  | { readonly kind: 'string'; readonly value: string; readonly tok: Token; readonly endOffset: number }
  | {
      readonly kind: 'unary';
      readonly op: '+' | '-' | '!';
      readonly arg: Expr;
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'binary';
      readonly op: string;
      readonly left: Expr;
      readonly right: Expr;
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'prop';
      readonly target: Expr;
      readonly prop: string;
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'index';
      readonly target: Expr;
      readonly index: Expr;
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'call';
      readonly callee: Expr;
      readonly args: readonly Expr[];
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'new';
      readonly callee: Expr;
      readonly args: readonly Expr[];
      readonly tok: Token;
      readonly endOffset: number;
    }
  | {
      readonly kind: 'array';
      readonly elements: readonly Expr[];
      readonly tok: Token;
      readonly endOffset: number;
    }
  | { readonly kind: 'other'; readonly tok: Token; readonly endOffset: number };

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const REGEX_PRECEDING_PUNCTS = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  ';',
  '??',
  '&&',
  '||',
  '=>',
]);
const REGEX_PRECEDING_KEYWORDS = new Set(['return', 'case', 'throw', 'typeof', 'void', 'in', 'of']);

function canStartRegex(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.kind === 'punct') return REGEX_PRECEDING_PUNCTS.has(prev.text);
  if (prev.kind === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prev.text);
  return false;
}

export function tokenizeTs(src: string): Token[] {
  const tokens: Token[] = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (count = 1): void => {
    for (let k = 0; k < count && i < n; k++) {
      if (src[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < n) {
    const ch = src[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance(1);
      continue;
    }

    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') advance(1);
      continue;
    }

    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      advance(2);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        advance(1);
      }
      if (i < n) advance(2);
      continue;
    }

    // Regex literal
    if (ch === '/' && src[i + 1] !== '=' && canStartRegex(tokens[tokens.length - 1])) {
      const startOff = i;
      const startLine = line;
      const startCol = col;
      advance(1);
      let inClass = false;
      while (i < n) {
        const c = src[i];
        if (c === '\\') {
          advance(2);
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          advance(1);
          while (i < n && /[a-z]/i.test(src[i])) advance(1);
          break;
        } else if (c === '\n') {
          break;
        }
        advance(1);
      }
      tokens.push({
        kind: 'string',
        text: src.slice(startOff, i),
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }

    // String or template literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      const startOff = i;
      const startLine = line;
      const startCol = col;
      advance(1);
      let inner = '';
      while (i < n) {
        const c = src[i];
        if (c === '\\') {
          if (i + 1 < n) inner += src[i + 1];
          advance(2);
          continue;
        }
        if (c === quote) {
          advance(1);
          break;
        }
        inner += c;
        advance(1);
      }
      tokens.push({
        kind: 'string',
        text: inner,
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }

    // Numeric literal
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' && i + 1 < n && src[i + 1] >= '0' && src[i + 1] <= '9')
    ) {
      const startOff = i;
      const startLine = line;
      const startCol = col;
      if (ch === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        advance(2);
        while (i < n && /[0-9a-fA-F_]/.test(src[i])) advance(1);
      } else {
        while (i < n && /[0-9_]/.test(src[i])) advance(1);
        if (i < n && src[i] === '.') {
          advance(1);
          while (i < n && /[0-9_]/.test(src[i])) advance(1);
        }
        if (i < n && (src[i] === 'e' || src[i] === 'E')) {
          advance(1);
          if (i < n && (src[i] === '+' || src[i] === '-')) advance(1);
          while (i < n && /[0-9_]/.test(src[i])) advance(1);
        }
      }
      tokens.push({
        kind: 'number',
        text: src.slice(startOff, i).replace(/_/g, ''),
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }

    // Identifier
    if (/[A-Za-z_$]/.test(ch)) {
      const startOff = i;
      const startLine = line;
      const startCol = col;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) advance(1);
      tokens.push({
        kind: 'ident',
        text: src.slice(startOff, i),
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }

    // Multi-char operators
    const startOff = i;
    const startLine = line;
    const startCol = col;
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    if (three === '===' || three === '!==' || three === '...') {
      advance(3);
      tokens.push({
        kind: 'punct',
        text: three,
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }
    if (
      two === '=>' ||
      two === '??' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!=' ||
      two === '&&' ||
      two === '||' ||
      two === '?.'
    ) {
      advance(2);
      tokens.push({
        kind: 'punct',
        text: two,
        line: startLine,
        column: startCol,
        offset: startOff,
        endOffset: i,
      });
      continue;
    }

    advance(1);
    tokens.push({
      kind: 'punct',
      text: ch,
      line: startLine,
      column: startCol,
      offset: startOff,
      endOffset: i,
    });
  }

  return tokens;
}

class ExprParser {
  private pos = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  get index(): number {
    return this.pos;
  }

  set index(v: number) {
    this.pos = v;
  }

  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  next(): Token | undefined {
    const t = this.tokens[this.pos];
    if (t) this.pos++;
    return t;
  }

  matchPunct(text: string): boolean {
    const t = this.peek();
    if (t && t.kind === 'punct' && t.text === text) {
      this.pos++;
      return true;
    }
    return false;
  }

  /** Try to skip `<TypeArgs>` immediately preceding `(` (e.g. `attribute<'float'>(...)`). */
  private trySkipCallTypeArgs(): void {
    const t0 = this.peek();
    if (!t0 || t0.kind !== 'punct' || t0.text !== '<') return;
    const saved = this.pos;
    let depth = 0;
    while (this.pos < this.tokens.length) {
      const tk = this.tokens[this.pos];
      if (tk.kind === 'punct') {
        if (tk.text === '<') depth++;
        else if (tk.text === '>') {
          depth--;
          if (depth === 0) {
            this.pos++;
            const after = this.peek();
            if (after && after.kind === 'punct' && after.text === '(') {
              return;
            }
            break;
          }
        } else if (tk.text === ';' || tk.text === '{' || tk.text === '}') {
          break;
        }
      }
      this.pos++;
    }
    this.pos = saved;
  }

  /** Skip a trailing TypeScript `as Type` or `satisfies Type` suffix inside an expression. */
  private trySkipTypeAssertion(): void {
    while (true) {
      const t = this.peek();
      if (!t || t.kind !== 'ident' || (t.text !== 'as' && t.text !== 'satisfies')) return;
      this.pos++;
      // Skip simple/qualified type + optional `<...>` or `[...]`
      const first = this.peek();
      if (first && first.kind === 'ident' && first.text === 'const') {
        this.pos++;
        continue;
      }
      while (this.pos < this.tokens.length) {
        const cur = this.peek();
        if (!cur) break;
        if (cur.kind === 'ident') {
          this.pos++;
          if (this.peek()?.kind === 'punct' && this.peek()?.text === '.') {
            this.pos++;
            continue;
          }
        } else if (cur.kind === 'punct' && cur.text === '<') {
          this.skipBalanced('<', '>');
        } else {
          break;
        }
        if (this.peek()?.kind !== 'punct' || this.peek()?.text !== '<') break;
      }
    }
  }

  skipBalanced(openText: string, closeText: string): void {
    let depth = 0;
    while (this.pos < this.tokens.length) {
      const t = this.tokens[this.pos++];
      if (t.kind === 'punct') {
        if (t.text === openText) depth++;
        else if (t.text === closeText) {
          depth--;
          if (depth <= 0) return;
        }
      }
    }
  }

  parseExpression(): Expr {
    return this.parseNullish();
  }

  private parseNullish(): Expr {
    let left = this.parseComparison();
    while (true) {
      const t = this.peek();
      if (t && t.kind === 'punct' && (t.text === '??' || t.text === '||' || t.text === '&&')) {
        this.pos++;
        const right = this.parseComparison();
        left = {
          kind: 'binary',
          op: t.text,
          left,
          right,
          tok: left.tok,
          endOffset: right.endOffset,
        };
      } else {
        break;
      }
    }
    // Ternary `cond ? a : b` -> skip/consume cleanly so surrounding calls parse all args
    if (this.matchPunct('?')) {
      const branchA = this.parseExpression();
      if (this.matchPunct(':')) {
        const branchB = this.parseExpression();
        return { kind: 'other', tok: left.tok, endOffset: branchB.endOffset };
      }
      return { kind: 'other', tok: left.tok, endOffset: branchA.endOffset };
    }
    return left;
  }

  private parseComparison(): Expr {
    let left = this.parseAdditive();
    while (true) {
      const t = this.peek();
      if (
        t &&
        t.kind === 'punct' &&
        (t.text === '<' ||
          t.text === '<=' ||
          t.text === '>' ||
          t.text === '>=' ||
          t.text === '===' ||
          t.text === '!==' ||
          t.text === '==' ||
          t.text === '!=')
      ) {
        this.pos++;
        const right = this.parseAdditive();
        left = {
          kind: 'binary',
          op: t.text,
          left,
          right,
          tok: left.tok,
          endOffset: right.endOffset,
        };
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (true) {
      const t = this.peek();
      if (t && t.kind === 'punct' && (t.text === '+' || t.text === '-')) {
        this.pos++;
        const right = this.parseMultiplicative();
        left = {
          kind: 'binary',
          op: t.text,
          left,
          right,
          tok: left.tok,
          endOffset: right.endOffset,
        };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();
      if (t && t.kind === 'punct' && (t.text === '*' || t.text === '/' || t.text === '%')) {
        this.pos++;
        const right = this.parseUnary();
        left = {
          kind: 'binary',
          op: t.text,
          left,
          right,
          tok: left.tok,
          endOffset: right.endOffset,
        };
        this.trySkipTypeAssertion();
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t && t.kind === 'punct' && (t.text === '+' || t.text === '-' || t.text === '!')) {
      this.pos++;
      const arg = this.parseUnary();
      return {
        kind: 'unary',
        op: t.text,
        arg,
        tok: t,
        endOffset: arg.endOffset,
      };
    }
    const expr = this.parsePostfix();
    this.trySkipTypeAssertion();
    return expr;
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();

    while (true) {
      this.trySkipCallTypeArgs();
      const t = this.peek();
      if (!t || t.kind !== 'punct') break;

      if ((t.text === '.' || t.text === '?.') && this.peek(1)?.kind === 'ident') {
        this.pos++;
        const propTok = this.next()!;
        expr = {
          kind: 'prop',
          target: expr,
          prop: propTok.text,
          tok: expr.tok,
          endOffset: propTok.endOffset,
        };
      } else if (t.text === '(') {
        this.pos++;
        const args: Expr[] = [];
        while (this.pos < this.tokens.length) {
          const pk = this.peek();
          if (!pk || (pk.kind === 'punct' && pk.text === ')')) break;
          if (pk.kind === 'punct' && pk.text === '...') this.pos++;
          args.push(this.parseExpression());
          if (!this.matchPunct(',')) break;
        }
        const closeTok = this.peek()?.text === ')' ? this.next()! : t;
        expr = {
          kind: 'call',
          callee: expr,
          args,
          tok: expr.tok,
          endOffset: closeTok.endOffset,
        };
      } else if (t.text === '[') {
        this.pos++;
        const idxExpr = this.parseExpression();
        const closeTok = this.peek()?.text === ']' ? this.next()! : t;
        expr = {
          kind: 'index',
          target: expr,
          index: idxExpr,
          tok: expr.tok,
          endOffset: closeTok.endOffset,
        };
      } else if (t.text === '!' && this.peek(1)?.kind === 'punct' && this.peek(1)?.text === '.') {
        // Non-null assertion `foo!.bar`
        this.pos++;
      } else {
        break;
      }
    }

    return expr;
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (!t) {
      const dummy: Token = { kind: 'punct', text: '', line: 1, column: 1, offset: 0, endOffset: 0 };
      return { kind: 'other', tok: dummy, endOffset: 0 };
    }

    if (t.kind === 'number') {
      this.pos++;
      return { kind: 'number', value: Number(t.text), tok: t, endOffset: t.endOffset };
    }

    if (t.kind === 'string') {
      this.pos++;
      return { kind: 'string', value: t.text, tok: t, endOffset: t.endOffset };
    }

    if (t.kind === 'ident') {
      if (t.text === 'new') {
        this.pos++;
        let callee = this.parsePrimary();
        while (this.peek()?.kind === 'punct' && this.peek()?.text === '.' && this.peek(1)?.kind === 'ident') {
          this.pos++;
          const pTok = this.next()!;
          callee = {
            kind: 'prop',
            target: callee,
            prop: pTok.text,
            tok: callee.tok,
            endOffset: pTok.endOffset,
          };
        }
        this.trySkipCallTypeArgs();
        const args: Expr[] = [];
        let endOff = callee.endOffset;
        if (this.matchPunct('(')) {
          while (this.pos < this.tokens.length) {
            const pk = this.peek();
            if (!pk || (pk.kind === 'punct' && pk.text === ')')) break;
            args.push(this.parseExpression());
            if (!this.matchPunct(',')) break;
          }
          const close = this.peek()?.text === ')' ? this.next()! : t;
          endOff = close.endOffset;
        }
        return { kind: 'new', callee, args, tok: t, endOffset: endOff };
      }

      this.pos++;
      return { kind: 'ident', name: t.text, tok: t, endOffset: t.endOffset };
    }

    if (t.kind === 'punct' && t.text === '(') {
      const saved = this.pos;
      this.skipBalanced('(', ')');
      // Check if this parenthesized group is an arrow function `(a, b): T => ...`
      let probe = this.pos;
      if (this.tokens[probe]?.kind === 'punct' && this.tokens[probe]?.text === ':') {
        probe++;
        while (probe < this.tokens.length) {
          const tk = this.tokens[probe];
          if (tk.kind === 'punct' && tk.text === '=>') break;
          if (tk.kind === 'punct' && (tk.text === ';' || tk.text === '{')) break;
          probe++;
        }
      }
      if (this.tokens[probe]?.kind === 'punct' && this.tokens[probe]?.text === '=>') {
        this.pos = probe + 1;
        if (this.peek()?.kind === 'punct' && this.peek()?.text === '{') {
          this.skipBalanced('{', '}');
        } else {
          this.parseExpression();
        }
        const last = this.tokens[Math.max(0, this.pos - 1)] ?? t;
        return { kind: 'other', tok: t, endOffset: last.endOffset };
      }

      this.pos = saved + 1;
      const inner = this.parseExpression();
      this.matchPunct(')');
      return inner;
    }

    if (t.kind === 'punct' && t.text === '[') {
      this.pos++;
      const elements: Expr[] = [];
      while (this.pos < this.tokens.length) {
        const pk = this.peek();
        if (!pk || (pk.kind === 'punct' && pk.text === ']')) break;
        if (pk.kind === 'punct' && pk.text === '...') this.pos++;
        elements.push(this.parseExpression());
        if (!this.matchPunct(',')) break;
      }
      const close = this.peek()?.text === ']' ? this.next()! : t;
      return { kind: 'array', elements, tok: t, endOffset: close.endOffset };
    }

    if (t.kind === 'punct' && t.text === '{') {
      this.skipBalanced('{', '}');
      const last = this.tokens[Math.max(0, this.pos - 1)] ?? t;
      return { kind: 'other', tok: t, endOffset: last.endOffset };
    }

    this.pos++;
    return { kind: 'other', tok: t, endOffset: t.endOffset };
  }
}

interface ParsedConstDecl {
  readonly name: string;
  readonly isConst: boolean;
  readonly init: Expr;
}

interface ParsedFunctionDecl {
  readonly name: string;
  readonly paramNames: readonly string[];
}

function extractParameterNamesFromParens(tokens: readonly Token[], openParenIdx: number): {
  paramNames: string[];
  afterCloseIdx: number;
} {
  const paramNames: string[] = [];
  let i = openParenIdx + 1;
  let expectingParam = true;
  let depthParen = 0;
  let depthAngle = 0;
  let depthBracket = 0;
  let depthBrace = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (
      depthParen === 0 &&
      depthAngle === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      t.kind === 'punct' &&
      t.text === ')'
    ) {
      return { paramNames, afterCloseIdx: i + 1 };
    }

    if (
      expectingParam &&
      depthParen === 0 &&
      depthAngle === 0 &&
      depthBracket === 0 &&
      depthBrace === 0
    ) {
      if (t.kind === 'punct' && t.text === '...') {
        i++;
        continue;
      }
      if (t.kind === 'ident' && t.text !== 'readonly') {
        paramNames.push(t.text);
        expectingParam = false;
        i++;
        continue;
      }
      if (t.kind === 'punct' && (t.text === '{' || t.text === '[')) {
        paramNames.push('');
        expectingParam = false;
      }
    }

    if (t.kind === 'punct') {
      if (t.text === '(') depthParen++;
      else if (t.text === ')') depthParen = Math.max(0, depthParen - 1);
      else if (t.text === '<') depthAngle++;
      else if (t.text === '>') depthAngle = Math.max(0, depthAngle - 1);
      else if (t.text === '[') depthBracket++;
      else if (t.text === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (t.text === '{') depthBrace++;
      else if (t.text === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (
        t.text === ',' &&
        depthParen === 0 &&
        depthAngle === 0 &&
        depthBracket === 0 &&
        depthBrace === 0
      ) {
        expectingParam = true;
      }
    }
    i++;
  }
  return { paramNames, afterCloseIdx: i };
}

/** Skip a TypeScript type annotation starting right after `:` up to `=` or `;` or `{`. */
function skipTypeAnnotationUntilEquals(tokens: readonly Token[], startIdx: number): number {
  let i = startIdx;
  let depthAngle = 0;
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (
      depthAngle === 0 &&
      depthParen === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      t.kind === 'punct' &&
      (t.text === '=' || t.text === ';' || t.text === ',')
    ) {
      return i;
    }
    if (t.kind === 'punct') {
      if (t.text === '<') depthAngle++;
      else if (t.text === '>') depthAngle = Math.max(0, depthAngle - 1);
      else if (t.text === '(') depthParen++;
      else if (t.text === ')') depthParen = Math.max(0, depthParen - 1);
      else if (t.text === '[') depthBracket++;
      else if (t.text === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (t.text === '{') depthBrace++;
      else if (t.text === '}') depthBrace = Math.max(0, depthBrace - 1);
    }
    i++;
  }
  return i;
}

function collectProgramConstructs(tokens: readonly Token[]): {
  decls: readonly ParsedConstDecl[];
  funcs: readonly ParsedFunctionDecl[];
  exprs: readonly Expr[];
} {
  const decls: ParsedConstDecl[] = [];
  const funcs: ParsedFunctionDecl[] = [];
  const exprs: Expr[] = [];
  const parser = new ExprParser(tokens);

  while (parser.index < tokens.length) {
    const t = parser.peek()!;

    // Skip `type Foo = ...` and `interface Foo { ... }` declarations completely
    if (
      t.kind === 'ident' &&
      (t.text === 'interface' || t.text === 'type') &&
      tokens[parser.index + 1]?.kind === 'ident'
    ) {
      parser.index += 2;
      if (t.text === 'interface') {
        while (parser.index < tokens.length && parser.peek()?.text !== '{') parser.index++;
        if (parser.peek()?.text === '{') parser.skipBalanced('{', '}');
      } else {
        while (parser.index < tokens.length && parser.peek()?.text !== ';') {
          if (parser.peek()?.text === '{') parser.skipBalanced('{', '}');
          else parser.index++;
        }
        parser.matchPunct(';');
      }
      continue;
    }

    // Skip `import ...` statements
    if (t.kind === 'ident' && t.text === 'import' && tokens[parser.index + 1]?.text !== '(') {
      parser.index++;
      while (parser.index < tokens.length && parser.peek()?.text !== ';') {
        if (parser.peek()?.text === '{') parser.skipBalanced('{', '}');
        else parser.index++;
      }
      parser.matchPunct(';');
      continue;
    }

    // `function foo(p: V3, ...)`
    if (t.kind === 'ident' && t.text === 'function') {
      parser.index++;
      const nameTok = parser.peek();
      if (nameTok && nameTok.kind === 'ident') {
        const fnName = nameTok.text;
        parser.index++;
        if (parser.peek()?.text === '<') parser.skipBalanced('<', '>');
        if (parser.peek()?.text === '(') {
          const { paramNames, afterCloseIdx } = extractParameterNamesFromParens(tokens, parser.index);
          funcs.push({ name: fnName, paramNames });
          // Skip optional return type up to `{`
          let k = afterCloseIdx;
          if (tokens[k]?.text === ':') {
            let dA = 0;
            let dP = 0;
            let dB = 0;
            k++;
            while (k < tokens.length) {
              const tk = tokens[k];
              if (dA === 0 && dP === 0 && dB === 0 && tk.kind === 'punct' && (tk.text === '{' || tk.text === ';')) {
                break;
              }
              if (tk.kind === 'punct') {
                if (tk.text === '<') dA++;
                else if (tk.text === '>') dA = Math.max(0, dA - 1);
                else if (tk.text === '(') dP++;
                else if (tk.text === ')') dP = Math.max(0, dP - 1);
                else if (tk.text === '[') dB++;
                else if (tk.text === ']') dB = Math.max(0, dB - 1);
              }
              k++;
            }
          }
          parser.index = k;
        }
      }
      continue;
    }

    // `const / let x (: Type)? = ...`
    if (t.kind === 'ident' && (t.text === 'const' || t.text === 'let')) {
      const isConst = t.text === 'const';
      parser.index++;
      const nameTok = parser.peek();
      if (nameTok && nameTok.kind === 'ident') {
        const varName = nameTok.text;
        parser.index++;
        if (parser.peek()?.kind === 'punct' && parser.peek()?.text === ':') {
          parser.index = skipTypeAnnotationUntilEquals(tokens, parser.index + 1);
        }
        if (parser.matchPunct('=')) {
          // Check if RHS is an arrow function `const fn = (p: V3) => { ... }`
          if (parser.peek()?.kind === 'punct' && parser.peek()?.text === '(') {
            const { paramNames, afterCloseIdx } = extractParameterNamesFromParens(tokens, parser.index);
            let probe = afterCloseIdx;
            if (tokens[probe]?.text === ':') {
              while (probe < tokens.length && tokens[probe]?.text !== '=>' && tokens[probe]?.text !== ';') {
                probe++;
              }
            }
            if (tokens[probe]?.text === '=>') {
              funcs.push({ name: varName, paramNames });
              parser.index = probe + 1;
              continue;
            }
          }
          const init = parser.parseExpression();
          decls.push({ name: varName, isConst, init });
          exprs.push(init);
          continue;
        }
      }
      continue;
    }

    // Standalone expressions (e.g. `mat.colorNode = ...`, `return ...`, function calls)
    if (
      t.kind === 'ident' &&
      t.text !== 'export' &&
      t.text !== 'default' &&
      t.text !== 'async' &&
      t.text !== 'return' &&
      t.text !== 'if' &&
      t.text !== 'else' &&
      t.text !== 'for' &&
      t.text !== 'while' &&
      t.text !== 'switch' &&
      t.text !== 'case' &&
      t.text !== 'break' &&
      t.text !== 'continue'
    ) {
      const before = parser.index;
      const expr = parser.parseExpression();
      exprs.push(expr);
      if (parser.index === before) parser.index++;
      continue;
    }

    parser.index++;
  }

  return { decls, funcs, exprs };
}

function extractNumericLiteral(
  expr: Expr,
  numericConsts: ReadonlyMap<string, number>,
): number | null {
  if (expr.kind === 'number') {
    return Number.isFinite(expr.value) ? expr.value : null;
  }
  if (expr.kind === 'unary' && (expr.op === '-' || expr.op === '+')) {
    const inner = extractNumericLiteral(expr.arg, numericConsts);
    if (inner === null) return null;
    return expr.op === '-' ? -inner : inner;
  }
  if (
    expr.kind === 'call' &&
    expr.callee.kind === 'ident' &&
    expr.callee.name === 'float' &&
    expr.args.length === 1
  ) {
    return extractNumericLiteral(expr.args[0], numericConsts);
  }
  if (expr.kind === 'ident') {
    return numericConsts.get(expr.name) ?? null;
  }
  return null;
}

function extractLiteralVecTuple(
  expr: Expr,
  numericConsts: ReadonlyMap<string, number>,
  vecConsts: ReadonlyMap<string, Vec3Tuple>,
): Vec3Tuple | null {
  if (expr.kind === 'ident') {
    return vecConsts.get(expr.name) ?? null;
  }
  if (expr.kind === 'call' && expr.callee.kind === 'ident') {
    if (expr.callee.name === 'vec3' && expr.args.length === 3) {
      const x = extractNumericLiteral(expr.args[0], numericConsts);
      const y = extractNumericLiteral(expr.args[1], numericConsts);
      const z = extractNumericLiteral(expr.args[2], numericConsts);
      if (x !== null && y !== null && z !== null && (x !== 0 || y !== 0 || z !== 0)) {
        return [x, y, z];
      }
    }
    if (expr.callee.name === 'vec2' && expr.args.length === 2) {
      const x = extractNumericLiteral(expr.args[0], numericConsts);
      const z = extractNumericLiteral(expr.args[1], numericConsts);
      if (x !== null && z !== null && (x !== 0 || z !== 0)) {
        return [x, 0, z];
      }
    }
  }
  if (expr.kind === 'new') {
    const isVector3 =
      (expr.callee.kind === 'ident' && expr.callee.name === 'Vector3') ||
      (expr.callee.kind === 'prop' && expr.callee.prop === 'Vector3');
    if (isVector3 && expr.args.length === 3) {
      const x = extractNumericLiteral(expr.args[0], numericConsts);
      const y = extractNumericLiteral(expr.args[1], numericConsts);
      const z = extractNumericLiteral(expr.args[2], numericConsts);
      if (x !== null && y !== null && z !== null && (x !== 0 || y !== 0 || z !== 0)) {
        return [x, y, z];
      }
    }
  }
  return null;
}

function walkExpr(root: Expr, visit: (e: Expr) => void): void {
  visit(root);
  switch (root.kind) {
    case 'unary':
      walkExpr(root.arg, visit);
      break;
    case 'binary':
      walkExpr(root.left, visit);
      walkExpr(root.right, visit);
      break;
    case 'prop':
      walkExpr(root.target, visit);
      break;
    case 'index':
      walkExpr(root.target, visit);
      walkExpr(root.index, visit);
      break;
    case 'call':
    case 'new':
      walkExpr(root.callee, visit);
      for (const a of root.args) walkExpr(a, visit);
      break;
    case 'array':
      for (const el of root.elements) walkExpr(el, visit);
      break;
    case 'ident':
    case 'number':
    case 'string':
    case 'other':
      break;
  }
}

/**
 * Statically audit a Q3 style operator TypeScript file for hardcoded scene-specific world
 * coordinates against `positionWorld` (`p.x`/`p.y`/`p.z` literal meter offsets, fixed scene X/Z
 * region gates, or world-coordinate offset tables like `canopyBayZs`), while allowing legitimate
 * shift-invariant world-space TSL:
 * - Frequency tiling (`positionWorld.mul(scale)`, `p.x.mul(freq)`, `p.z.div(pitch)`);
 * - Directional/normal vectors (`normalWorld.y`, slope/gravity dot products, `cameraPosition.sub(positionWorld)`);
 * - Sampling a bound `WorldCouplingField` DataTexture via uniform bounds (`p.xz.sub(uMinXZ).div(uSizeXZ)`).
 */
export function scanStyleSourceForHardcodedWorldCoords(
  sourceText: string,
  filePath: string,
): StyleSourceScanResult {
  const tokens = tokenizeTs(sourceText);
  const { decls, funcs, exprs } = collectProgramConstructs(tokens);

  const numericConsts = new Map<string, number>();
  const vecConsts = new Map<string, Vec3Tuple>();
  const funcsByName = new Map<string, readonly string[]>();

  for (const fn of funcs) {
    funcsByName.set(fn.name, fn.paramNames);
  }
  for (const d of decls) {
    if (!d.isConst) continue;
    const num = extractNumericLiteral(d.init, numericConsts);
    if (num !== null) {
      numericConsts.set(d.name, num);
    } else {
      const vec = extractLiteralVecTuple(d.init, numericConsts, vecConsts);
      if (vec !== null) {
        vecConsts.set(d.name, vec);
      }
    }
  }

  const worldVecAliases = new Set<string>(['positionWorld']);
  const worldAxisAliases = new Map<string, 'x' | 'y' | 'z'>();

  for (const fn of funcs) {
    for (const pName of fn.paramNames) {
      if (pName === 'worldPos' || pName === 'posWorld' || pName === 'positionWorld') {
        worldVecAliases.add(pName);
      }
    }
  }

  const isWorldVecExpr = (e: Expr): boolean => e.kind === 'ident' && worldVecAliases.has(e.name);
  const isWorldSwizzle2Expr = (e: Expr): boolean =>
    e.kind === 'prop' &&
    isWorldVecExpr(e.target) &&
    (e.prop === 'xz' || e.prop === 'xy' || e.prop === 'yz' || e.prop === 'zx');

  const getWorldAxis = (e: Expr): 'x' | 'y' | 'z' | null => {
    if (e.kind === 'ident') {
      return worldAxisAliases.get(e.name) ?? null;
    }
    if (e.kind === 'prop' && isWorldVecExpr(e.target)) {
      if (e.prop === 'x' || e.prop === 'y' || e.prop === 'z') return e.prop;
    }
    if (
      e.kind === 'call' &&
      e.callee.kind === 'ident' &&
      e.callee.name === 'float' &&
      e.args.length === 1
    ) {
      return getWorldAxis(e.args[0]);
    }
    return null;
  };

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const d of decls) {
      if (!worldVecAliases.has(d.name) && isWorldVecExpr(d.init)) {
        worldVecAliases.add(d.name);
        changed = true;
      }
      if (!worldAxisAliases.has(d.name)) {
        const directAxis = getWorldAxis(d.init);
        if (directAxis) {
          worldAxisAliases.set(d.name, directAxis);
          changed = true;
        } else if (
          d.init.kind === 'call' &&
          d.init.callee.kind === 'prop' &&
          (d.init.callee.prop === 'add' || d.init.callee.prop === 'sub') &&
          d.init.args.length === 1
        ) {
          const lhsAxis = getWorldAxis(d.init.callee.target);
          if (lhsAxis) {
            worldAxisAliases.set(d.name, lhsAxis);
            changed = true;
          }
        }
      }
    }
    for (const rootExpr of exprs) {
      walkExpr(rootExpr, (e) => {
        if (e.kind === 'call' && e.callee.kind === 'ident') {
          const pNames = funcsByName.get(e.callee.name);
          if (pNames) {
            e.args.forEach((arg, idx) => {
              const pName = pNames[idx];
              if (pName && !worldVecAliases.has(pName) && isWorldVecExpr(arg)) {
                worldVecAliases.add(pName);
                changed = true;
              }
            });
          }
        }
      });
    }
    if (!changed) break;
  }

  const hits: HardcodedWorldCoordHit[] = [];
  const ySmoothstepCandidates: HardcodedWorldCoordHit[] = [];
  const seenOffsets = new Set<number>();

  const recordHit = (
    expr: Expr,
    axis: 'x' | 'y' | 'z' | 'xyz',
    inferredCoordM: number | Vec3Tuple,
    reason: string,
    deferAsYSmoothstep = false,
  ): void => {
    const start = expr.tok.offset;
    if (!deferAsYSmoothstep && seenOffsets.has(start)) return;
    const rawSnippet = sourceText.slice(start, expr.endOffset).replace(/\s+/g, ' ').trim();
    const snippet = rawSnippet.length > 72 ? `${rawSnippet.slice(0, 69)}...` : rawSnippet;
    const hit: HardcodedWorldCoordHit = {
      line: expr.tok.line,
      column: expr.tok.column,
      axis,
      inferredCoordM:
        typeof inferredCoordM === 'number'
          ? round3(inferredCoordM)
          : [round3(inferredCoordM[0]), round3(inferredCoordM[1]), round3(inferredCoordM[2])],
      snippet,
      reason,
    };
    if (deferAsYSmoothstep) {
      ySmoothstepCandidates.push(hit);
    } else {
      seenOffsets.add(start);
      hits.push(hit);
    }
  };

  const isIndexedCoordTableLookup = (e: Expr): boolean => {
    if (e.kind === 'index') return true;
    if (e.kind === 'binary' && e.op === '??' && e.left.kind === 'index') return true;
    if (
      e.kind === 'call' &&
      e.callee.kind === 'ident' &&
      e.callee.name === 'float' &&
      e.args.length === 1
    ) {
      return isIndexedCoordTableLookup(e.args[0]);
    }
    return false;
  };

  for (const rootExpr of exprs) {
    walkExpr(rootExpr, (e) => {
      // 1. `.add(arg)` / `.sub(arg)` on unscaled positionWorld axes or vectors
      if (e.kind === 'call' && e.callee.kind === 'prop' && e.args.length === 1) {
        const method = e.callee.prop;
        const lhs = e.callee.target;
        const arg = e.args[0];
        if (method === 'add' || method === 'sub') {
          const lhsAxis = getWorldAxis(lhs);
          if (lhsAxis) {
            const lit = extractNumericLiteral(arg, numericConsts);
            if (lit !== null && Math.abs(lit) > 1e-6) {
              const coord = method === 'sub' ? lit : -lit;
              recordHit(
                e,
                lhsAxis,
                coord,
                `hardcoded world-${lhsAxis.toUpperCase()} coordinate offset (${coord >= 0 ? '+' : ''}${round3(coord)}m) against positionWorld.${lhsAxis}`,
              );
            } else if (isIndexedCoordTableLookup(arg)) {
              recordHit(
                e,
                lhsAxis,
                0,
                `scene coordinate array table indexed against positionWorld.${lhsAxis}`,
              );
            }
          } else {
            const rhsAxis = getWorldAxis(arg);
            if (rhsAxis) {
              const lit = extractNumericLiteral(lhs, numericConsts);
              if (lit !== null && Math.abs(lit) > 1e-6) {
                const coord = method === 'sub' ? lit : -lit;
                recordHit(
                  e,
                  rhsAxis,
                  coord,
                  `hardcoded world-${rhsAxis.toUpperCase()} elevation/coordinate (${coord >= 0 ? '+' : ''}${round3(coord)}m) against positionWorld.${rhsAxis}`,
                );
              }
            } else if (isWorldVecExpr(lhs) || isWorldSwizzle2Expr(lhs)) {
              const vecTuple = extractLiteralVecTuple(arg, numericConsts, vecConsts);
              if (vecTuple !== null) {
                const sign = method === 'sub' ? 1 : -1;
                const coords: Vec3Tuple = [
                  vecTuple[0] * sign,
                  vecTuple[1] * sign,
                  vecTuple[2] * sign,
                ];
                recordHit(
                  e,
                  'xyz',
                  coords,
                  `hardcoded world-XYZ vector offset [${coords.map(round3).join(', ')}]m against positionWorld`,
                );
              }
            }
          }
        }
      }

      // 2. `smoothstep(litA, litB, worldAxis)` & `step(lit, worldAxis)`
      if (e.kind === 'call' && e.callee.kind === 'ident') {
        const fn = e.callee.name;
        if (fn === 'smoothstep' && e.args.length === 3) {
          const axis = getWorldAxis(e.args[2]);
          if (axis) {
            const e0 = extractNumericLiteral(e.args[0], numericConsts);
            const e1 = extractNumericLiteral(e.args[1], numericConsts);
            if (e0 !== null && e1 !== null) {
              const mid = 0.5 * (e0 + e1);
              if (axis === 'x' || axis === 'z') {
                recordHit(
                  e,
                  axis,
                  mid,
                  `hardcoded world-${axis.toUpperCase()} region gate smoothstep(${round3(e0)}, ${round3(e1)}) on positionWorld.${axis}`,
                );
              } else {
                recordHit(
                  e,
                  'y',
                  mid,
                  `hardcoded world-Y elevation gate smoothstep(${round3(e0)}, ${round3(e1)}) on positionWorld.y`,
                  true,
                );
              }
            }
          }
        } else if (fn === 'step' && e.args.length === 2) {
          const axis1 = getWorldAxis(e.args[1]);
          const lit0 = extractNumericLiteral(e.args[0], numericConsts);
          if ((axis1 === 'x' || axis1 === 'z') && lit0 !== null) {
            recordHit(
              e,
              axis1,
              lit0,
              `hardcoded world-${axis1.toUpperCase()} coordinate step(${round3(lit0)}) on positionWorld.${axis1}`,
            );
          }
        }
      }

      // 3. Binary JS expressions `<worldAxis> +/-/</> <literal>`
      if (
        e.kind === 'binary' &&
        (e.op === '+' ||
          e.op === '-' ||
          e.op === '<' ||
          e.op === '<=' ||
          e.op === '>' ||
          e.op === '>=')
      ) {
        const lAxis = getWorldAxis(e.left);
        const rLit = extractNumericLiteral(e.right, numericConsts);
        if (lAxis && rLit !== null && Math.abs(rLit) > 1e-6) {
          const coord = e.op === '+' ? -rLit : rLit;
          recordHit(
            e,
            lAxis,
            coord,
            `hardcoded world-${lAxis.toUpperCase()} literal comparison/offset (${round3(coord)}m) on positionWorld.${lAxis}`,
          );
        }
      }
    });
  }

  if (ySmoothstepCandidates.length >= 3 || (hits.length > 0 && ySmoothstepCandidates.length > 0)) {
    for (const yh of ySmoothstepCandidates) {
      hits.push(yh);
    }
    hits.sort((a, b) => a.line - b.line || a.column - b.column);
  }

  let wx: number | null = null;
  let wy: number | null = null;
  let wz: number | null = null;
  for (const h of hits) {
    if (Array.isArray(h.inferredCoordM)) {
      if (wx === null) wx = h.inferredCoordM[0];
      if (wy === null) wy = h.inferredCoordM[1];
      if (wz === null) wz = h.inferredCoordM[2];
    } else if (typeof h.inferredCoordM === 'number') {
      if (h.axis === 'x' && wx === null) wx = h.inferredCoordM;
      if (h.axis === 'y' && wy === null) wy = h.inferredCoordM;
      if (h.axis === 'z' && wz === null) wz = h.inferredCoordM;
    }
  }

  return {
    filePath,
    pass: hits.length === 0,
    hits,
    inferredWorldPos: [wx ?? 0, wy ?? 0, wz ?? 0],
  };
}

export function findWorktreeRootFromDir(startDir: string): string {
  let curr = path.resolve(startDir);
  while (true) {
    if (
      fs.existsSync(path.join(curr, 'package.json')) &&
      fs.existsSync(path.join(curr, 'src'))
    ) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return path.resolve(startDir);
}

function resolveTsImportPath(
  specifier: string,
  importerAbsPath: string,
  worktreeRoot: string,
): string | null {
  let baseCandidate: string;
  if (specifier.startsWith('@/')) {
    baseCandidate = path.join(worktreeRoot, 'src', specifier.slice(2));
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    baseCandidate = path.resolve(path.dirname(importerAbsPath), specifier);
  } else {
    return null;
  }

  const candidates = [
    baseCandidate,
    `${baseCandidate}.ts`,
    `${baseCandidate}.tsx`,
    path.join(baseCandidate, 'index.ts'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile() && /\.(?:ts|tsx)$/.test(cand)) {
      return cand;
    }
  }
  return null;
}

function extractModuleSpecifiers(sourceText: string): string[] {
  const tokens = tokenizeTs(sourceText);
  const specs: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident' && (t.text === 'import' || t.text === 'export')) {
      // Dynamic `import('...')`
      if (
        t.text === 'import' &&
        tokens[i + 1]?.text === '(' &&
        tokens[i + 2]?.kind === 'string'
      ) {
        specs.push(tokens[i + 2].text);
        continue;
      }
      // Side-effect `import '...'`
      if (t.text === 'import' && tokens[i + 1]?.kind === 'string') {
        specs.push(tokens[i + 1].text);
        continue;
      }
      // `import ... from '...'` or `export ... from '...'`
      let j = i + 1;
      let braceDepth = 0;
      while (j < tokens.length) {
        const tj = tokens[j];
        if (tj.kind === 'punct') {
          if (tj.text === '{') braceDepth++;
          else if (tj.text === '}') braceDepth = Math.max(0, braceDepth - 1);
          else if (tj.text === ';' && braceDepth === 0) break;
        }
        if (
          braceDepth === 0 &&
          tj.kind === 'ident' &&
          tj.text === 'from' &&
          tokens[j + 1]?.kind === 'string'
        ) {
          specs.push(tokens[j + 1].text);
          break;
        }
        j++;
      }
    }
  }
  return specs;
}

function listSceneTsEntries(sceneDir: string): string[] {
  const entries: string[] = [];
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && /\.(?:ts|tsx)$/.test(ent.name)) {
        entries.push(full);
      }
    }
  };
  walk(sceneDir);
  return entries.sort();
}

/**
 * Walk the transitive TypeScript module graph of `sceneDir` and return every imported `.ts`
 * file residing under `<worktreeRoot>/src/styles/`.
 */
export function collectSceneImportedStyleSources(
  sceneDir: string,
): readonly StyleSourceInput[] {
  const worktreeRoot = findWorktreeRootFromDir(sceneDir);
  const srcRoot = path.join(worktreeRoot, 'src');
  const stylesRoot = path.join(srcRoot, 'styles');
  if (!fs.existsSync(stylesRoot)) return [];

  const queue = listSceneTsEntries(sceneDir);
  const visited = new Set<string>(queue);
  const styleFiles = new Map<string, string>();

  while (queue.length > 0) {
    const curr = queue.shift()!;
    let text: string;
    try {
      text = fs.readFileSync(curr, 'utf8');
    } catch {
      continue;
    }

    if (curr.startsWith(`${stylesRoot}${path.sep}`)) {
      const relPosix = path.relative(worktreeRoot, curr).split(path.sep).join('/');
      styleFiles.set(relPosix, text);
    }

    for (const spec of extractModuleSpecifiers(text)) {
      const resolved = resolveTsImportPath(spec, curr, worktreeRoot);
      if (!resolved || visited.has(resolved)) continue;
      if (
        resolved.startsWith(`${srcRoot}${path.sep}`) ||
        resolved.startsWith(`${path.resolve(sceneDir)}${path.sep}`)
      ) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return Array.from(styleFiles.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([filePath, sourceText]) => ({ filePath, sourceText }));
}

export function buildHardcodedWorldCoordFault(scanRes: StyleSourceScanResult): Fault {
  const preview = scanRes.hits
    .slice(0, 4)
    .map((h) => `L${h.line} \`${h.snippet}\``)
    .join(', ');
  const extraCount = Math.max(0, scanRes.hits.length - 4);
  const suffix = extraCount > 0 ? ` (+${extraCount} more)` : '';
  return {
    stage: 'LAW',
    rule: 'NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS',
    status: 'FAIL',
    mesh: scanRes.filePath,
    worldPos: scanRes.inferredWorldPos,
    measured: {
      hardcodedCoordHits: scanRes.hits.length,
      firstLine: scanRes.hits[0]?.line ?? 0,
    },
    expectedBand: {
      hardcodedCoordHits: 0,
    },
    physicalCause:
      `Style operator "${scanRes.filePath}" hardcodes ${scanRes.hits.length} scene-specific world-coordinate offset(s)/gate(s) against positionWorld (${preview}${suffix}); ` +
      'reusable src/styles/ operators must stay shift-invariant and sample bound WorldCouplingField uniforms instead of fixed scene XYZ coordinates.',
    owner: 'MATERIAL',
  };
}

export interface CameraDependentBakeHit {
  readonly line: number;
  readonly column: number;
  readonly kind: 'camera-matrix-proj' | 'hero-camera-ref' | 'camera-distance-cutoff';
  readonly scopeName: string;
  readonly snippet: string;
  readonly reason: string;
}

export interface CameraDependentBakeScanResult {
  readonly filePath: string;
  readonly pass: boolean;
  readonly hits: readonly CameraDependentBakeHit[];
}

interface FunctionScopeSpan {
  readonly name: string;
  readonly startIdx: number;
  readonly endIdx: number;
  readonly parentIdx: number | null;
}

function findMatchingBraceToken(tokens: readonly Token[], openBraceIdx: number): number {
  let depth = 0;
  for (let i = openBraceIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'punct') {
      if (t.text === '{') depth++;
      else if (t.text === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  return tokens.length - 1;
}

function extractFunctionScopeSpans(tokens: readonly Token[]): FunctionScopeSpan[] {
  const spans: FunctionScopeSpan[] = [];
  const activeStack: Array<{ spanIdx: number; endIdx: number }> = [];

  for (let i = 0; i < tokens.length; i++) {
    while (activeStack.length > 0 && i > activeStack[activeStack.length - 1].endIdx) {
      activeStack.pop();
    }
    const t = tokens[i];

    if (t.kind === 'ident' && t.text === 'function') {
      const nameTok = tokens[i + 1];
      let k = i + 1;
      if (nameTok?.kind === 'ident') k++;
      while (k < tokens.length && tokens[k]?.text !== '(' && tokens[k]?.text !== ';') k++;
      if (tokens[k]?.text === '(') {
        let pDepth = 0;
        while (k < tokens.length) {
          if (tokens[k].text === '(') pDepth++;
          else if (tokens[k].text === ')') {
            pDepth--;
            if (pDepth === 0) {
              k++;
              break;
            }
          }
          k++;
        }
        // Skip optional return type up to `{`
        while (k < tokens.length && tokens[k]?.text !== '{' && tokens[k]?.text !== ';') k++;
        if (tokens[k]?.text === '{') {
          const endIdx = findMatchingBraceToken(tokens, k);
          const parentIdx = activeStack.length > 0 ? activeStack[activeStack.length - 1].spanIdx : null;
          const spanIdx = spans.length;
          spans.push({
            name: nameTok?.kind === 'ident' ? nameTok.text : '<anonymous_fn>',
            startIdx: k,
            endIdx,
            parentIdx,
          });
          activeStack.push({ spanIdx, endIdx });
        }
      }
      continue;
    }

    if (
      t.kind === 'ident' &&
      (t.text === 'const' || t.text === 'let') &&
      tokens[i + 1]?.kind === 'ident'
    ) {
      const fnName = tokens[i + 1].text;
      let eqIdx = i + 2;
      let dA = 0;
      let dP = 0;
      let dB = 0;
      let dC = 0;
      while (eqIdx < tokens.length) {
        const tk = tokens[eqIdx];
        if (dA === 0 && dP === 0 && dB === 0 && dC === 0) {
          if (tk.kind === 'punct' && tk.text === '=') break;
          if (
            (tk.kind === 'punct' && tk.text === ';') ||
            (tk.kind === 'ident' && (tk.text === 'in' || tk.text === 'of'))
          ) {
            eqIdx = -1;
            break;
          }
        }
        if (tk.kind === 'punct') {
          if (tk.text === '<') dA++;
          else if (tk.text === '>') dA = Math.max(0, dA - 1);
          else if (tk.text === '(') dP++;
          else if (tk.text === ')') dP = Math.max(0, dP - 1);
          else if (tk.text === '[') dB++;
          else if (tk.text === ']') dB = Math.max(0, dB - 1);
          else if (tk.text === '{') dC++;
          else if (tk.text === '}') dC = Math.max(0, dC - 1);
        }
        eqIdx++;
      }
      if (eqIdx > 0 && tokens[eqIdx]?.text === '=') {
        let probe = eqIdx + 1;
        if (tokens[probe]?.kind === 'ident' && tokens[probe]?.text === 'async') probe++;
        if (tokens[probe]?.text === '<') {
          let aDepth = 0;
          while (probe < tokens.length) {
            if (tokens[probe].text === '<') aDepth++;
            else if (tokens[probe].text === '>') {
              aDepth--;
              if (aDepth === 0) {
                probe++;
                break;
              }
            }
            probe++;
          }
        }
        if (tokens[probe]?.text === '(') {
          let pDepth = 0;
          while (probe < tokens.length) {
            if (tokens[probe].text === '(') pDepth++;
            else if (tokens[probe].text === ')') {
              pDepth--;
              if (pDepth === 0) {
                probe++;
                break;
              }
            }
            probe++;
          }
          let arrowProbe = probe;
          while (
            arrowProbe < tokens.length &&
            tokens[arrowProbe]?.text !== '=>' &&
            tokens[arrowProbe]?.text !== ';' &&
            tokens[arrowProbe]?.text !== '{'
          ) {
            arrowProbe++;
          }
          if (tokens[arrowProbe]?.text === '=>' && tokens[arrowProbe + 1]?.text === '{') {
            const openBrace = arrowProbe + 1;
            const endIdx = findMatchingBraceToken(tokens, openBrace);
            const parentIdx = activeStack.length > 0 ? activeStack[activeStack.length - 1].spanIdx : null;
            const spanIdx = spans.length;
            spans.push({
              name: fnName,
              startIdx: openBrace,
              endIdx,
              parentIdx,
            });
            activeStack.push({ spanIdx, endIdx });
          }
        }
      }
    }
  }

  return spans;
}

const BAKE_SCOPE_NAME_RE = /(?:subdiv|bake.*(?:ao|occ|contact|seam)|contactAo|seamAo|vertexOcc)/i;
const SUBDIV_CALLEE_RE = /^subdivide(?:LongEdges|Manifold)/i;
const VERTEX_AO_ATTR_NAMES = new Set(['aAutoOcc', 'aIntraOcc', 'aVertexOcc']);
const CAMERA_PROJ_SYMBOLS = new Set([
  'camInvWorld',
  'matrixWorldInverse',
  'projectionMatrix',
  'estimateProjectedScreenShare',
  'pxPerMeterAt1m',
  'pxPerMeter',
  'edgePxSq',
  'MAX_SEAM_PX',
  'setFromProjectionMatrix',
]);
const CAMERA_DIST_VARS_RE = /^(?:dCam|camDist|distCam|distToCam|meshDistArr)$/i;

function scopeIsGeometryOrAoBaker(
  span: FunctionScopeSpan,
  tokens: readonly Token[],
): boolean {
  if (BAKE_SCOPE_NAME_RE.test(span.name)) return true;

  let hasVertexAoAttr = false;
  let hasAttrWriteOrSubdiv = false;
  let hasLoop = false;
  let hasGeometryAssign = false;

  for (let i = span.startIdx; i <= span.endIdx && i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident' && SUBDIV_CALLEE_RE.test(t.text)) {
      return true;
    }
    if (t.kind === 'string' && VERTEX_AO_ATTR_NAMES.has(t.text)) {
      hasVertexAoAttr = true;
    }
    if (t.kind === 'ident' && (t.text === 'setAttribute' || t.text === 'occArr' || t.text === 'occOut')) {
      hasAttrWriteOrSubdiv = true;
    }
    if (t.kind === 'ident' && (t.text === 'for' || t.text === 'while')) {
      hasLoop = true;
    }
    if (
      t.kind === 'ident' &&
      t.text === 'geometry' &&
      tokens[i - 1]?.text === '.' &&
      tokens[i + 1]?.text === '='
    ) {
      hasGeometryAssign = true;
    }
  }

  if (hasVertexAoAttr && hasAttrWriteOrSubdiv) return true;
  if (hasLoop && hasGeometryAssign) return true;
  return false;
}

/**
 * Collect all `.ts` / `.tsx` scene files under `sceneDir` with paths relative to the worktree root.
 */
export function collectSceneBuilderSources(sceneDir: string): readonly StyleSourceInput[] {
  const worktreeRoot = findWorktreeRootFromDir(sceneDir);
  const files = listSceneTsEntries(sceneDir);
  const out: StyleSourceInput[] = [];
  for (const absPath of files) {
    try {
      const sourceText = fs.readFileSync(absPath, 'utf8');
      const relPosix = path.relative(worktreeRoot, absPath).split(path.sep).join('/');
      out.push({ filePath: relPosix, sourceText });
    } catch {
      // Skip unreadable file
    }
  }
  return out;
}

/**
 * Statically audit a scene TypeScript file for camera-frustum-dependent geometry subdivision or
 * vertex Contact AO baking (`NO_CAMERA_DEPENDENT_SCENE_BAKING`).
 *
 * Seam subdivision and vertex AO (`aAutoOcc`) must be 100% world-space camera-invariant so
 * scenes remain solid under arbitrary `oblique_45`, `360°` roam, and interactive camera orbits.
 */
export function scanSceneSourceForCameraDependentBaking(
  sourceText: string,
  filePath: string,
): CameraDependentBakeScanResult {
  const tokens = tokenizeTs(sourceText);
  const spans = extractFunctionScopeSpans(tokens);

  const bakingSpanIndices = new Set<number>();
  for (let s = 0; s < spans.length; s++) {
    if (scopeIsGeometryOrAoBaker(spans[s], tokens)) {
      bakingSpanIndices.add(s);
    }
  }

  // Propagate to top-level helper functions directly called from inside a baking scope
  const spansByName = new Map<string, number[]>();
  for (let s = 0; s < spans.length; s++) {
    const name = spans[s].name;
    const list = spansByName.get(name) ?? [];
    list.push(s);
    spansByName.set(name, list);
  }
  const propQueue = Array.from(bakingSpanIndices);
  while (propQueue.length > 0) {
    const sIdx = propQueue.shift()!;
    const sp = spans[sIdx];
    for (let i = sp.startIdx; i <= sp.endIdx && i < tokens.length; i++) {
      const t = tokens[i];
      if (t.kind === 'ident' && tokens[i + 1]?.text === '(') {
        const targets = spansByName.get(t.text);
        if (targets) {
          for (const tgt of targets) {
            if (!bakingSpanIndices.has(tgt)) {
              bakingSpanIndices.add(tgt);
              propQueue.push(tgt);
            }
          }
        }
      }
    }
  }

  // Build non-overlapping token index ranges for all baking scopes (plus top-level residue if top-level does baking)
  const ranges: Array<{ name: string; startIdx: number; endIdx: number }> = [];
  for (const sIdx of bakingSpanIndices) {
    const sp = spans[sIdx];
    // Skip if an ancestor scope is already in bakingSpanIndices
    let anc = sp.parentIdx;
    let coveredByAncestor = false;
    while (anc !== null) {
      if (bakingSpanIndices.has(anc)) {
        coveredByAncestor = true;
        break;
      }
      anc = spans[anc].parentIdx;
    }
    if (!coveredByAncestor) {
      ranges.push({ name: sp.name, startIdx: sp.startIdx, endIdx: sp.endIdx });
    }
  }

  const hits: CameraDependentBakeHit[] = [];
  const seenOffsets = new Set<number>();

  const pushHit = (
    tokIdx: number,
    endTokIdx: number,
    kind: CameraDependentBakeHit['kind'],
    scopeName: string,
    reason: string,
  ): void => {
    const startTok = tokens[tokIdx];
    const endTok = tokens[Math.min(tokens.length - 1, endTokIdx)];
    if (!startTok || !endTok) return;
    if (seenOffsets.has(startTok.offset)) return;
    seenOffsets.add(startTok.offset);
    const raw = sourceText.slice(startTok.offset, endTok.endOffset).replace(/\s+/g, ' ').trim();
    const snippet = raw.length > 72 ? `${raw.slice(0, 69)}...` : raw;
    hits.push({
      line: startTok.line,
      column: startTok.column,
      kind,
      scopeName,
      snippet,
      reason,
    });
  };

  for (const range of ranges) {
    for (let i = range.startIdx; i <= range.endIdx && i < tokens.length; i++) {
      const t = tokens[i];
      if (t.kind !== 'ident') continue;

      // 1. Camera matrix / screen-space projection dependencies inside geometry/AO baking
      if (CAMERA_PROJ_SYMBOLS.has(t.text)) {
        pushHit(
          i,
          i,
          'camera-matrix-proj',
          range.name,
          `camera-dependent projection symbol "${t.text}" inside "${range.name}"`,
        );
        continue;
      }
      if (
        (t.text === 'project' || t.text === 'unproject') &&
        tokens[i - 1]?.text === '.' &&
        tokens[i + 1]?.text === '('
      ) {
        pushHit(
          Math.max(range.startIdx, i - 2),
          i + 1,
          'camera-matrix-proj',
          range.name,
          `camera ".${t.text}()" screen projection inside "${range.name}"`,
        );
        continue;
      }

      // 2. References to `cameras.hero` inside geometry/AO baking
      if (t.text === 'cameras' && tokens[i + 1]?.text === '.' && tokens[i + 2]?.text === 'hero') {
        const startI = tokens[i - 1]?.text === '.' && i >= 2 ? i - 2 : i;
        pushHit(
          startI,
          i + 2,
          'hero-camera-ref',
          range.name,
          `hero camera reference "cameras.hero" inside "${range.name}"`,
        );
        continue;
      }

      // 3. Camera distance cutoffs (e.g. `dCam > 37.0`, `meshDistArr[i] > 38.5`, `dist <= 40`)
      if (CAMERA_DIST_VARS_RE.test(t.text)) {
        let j = i + 1;
        if (tokens[j]?.text === '[') {
          while (j <= range.endIdx && tokens[j]?.text !== ']') j++;
          j++;
        }
        const op = tokens[j];
        const rhs = tokens[j + 1];
        if (
          op?.kind === 'punct' &&
          (op.text === '<' || op.text === '<=' || op.text === '>' || op.text === '>=') &&
          rhs?.kind === 'number'
        ) {
          pushHit(
            i,
            j + 1,
            'camera-distance-cutoff',
            range.name,
            `camera distance cutoff "${t.text} ${op.text} ${rhs.text}" inside "${range.name}"`,
          );
          continue;
        }
      }
      if (
        t.text === 'distanceTo' &&
        tokens[i - 1]?.text === '.' &&
        tokens[i + 1]?.text === '(' &&
        tokens[i + 2]?.kind === 'ident' &&
        /cam/i.test(tokens[i + 2].text)
      ) {
        pushHit(
          Math.max(range.startIdx, i - 2),
          i + 3,
          'camera-distance-cutoff',
          range.name,
          `camera distance measurement ".distanceTo(${tokens[i + 2].text})" inside "${range.name}"`,
        );
      }
    }
  }

  return {
    filePath,
    pass: hits.length === 0,
    hits,
  };
}

export function buildCameraDependentBakingFault(scanRes: CameraDependentBakeScanResult): Fault {
  const preview = scanRes.hits
    .slice(0, 4)
    .map((h) => `L${h.line} \`${h.snippet}\``)
    .join(', ');
  const extraCount = Math.max(0, scanRes.hits.length - 4);
  const suffix = extraCount > 0 ? ` (+${extraCount} more)` : '';
  return {
    stage: 'LAW',
    rule: 'NO_CAMERA_DEPENDENT_SCENE_BAKING',
    status: 'FAIL',
    mesh: scanRes.filePath,
    measured: {
      cameraDependentBakeHits: scanRes.hits.length,
      firstLine: scanRes.hits[0]?.line ?? 0,
    },
    expectedBand: {
      cameraDependentBakeHits: 0,
    },
    physicalCause:
      `Scene builder "${scanRes.filePath}" uses ${scanRes.hits.length} camera-frustum / hero-camera dependency(ies) inside geometry subdivision or vertex Contact AO baking (${preview}${suffix}); ` +
      'seam subdivision and Contact AO (aAutoOcc) must be 100% world-space camera-invariant.',
    owner: 'GEOMETRY',
  };
}
