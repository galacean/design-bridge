export type ExpressionStatement =
  | { type: 'BlockStatement'; body: ExpressionStatement[] }
  | { type: 'EmptyStatement' }
  | { type: 'VariableDeclaration'; kind: 'var' | 'let' | 'const'; declarations: VariableDeclarator[] }
  | { type: 'FunctionDeclaration'; name: string; params: string[]; body: ExpressionStatement[] }
  | { type: 'ExpressionStatement'; expression: ExpressionNode }
  | { type: 'IfStatement'; test: ExpressionNode; consequent: ExpressionStatement; alternate?: ExpressionStatement }
  | { type: 'WhileStatement'; test: ExpressionNode; body: ExpressionStatement }
  | { type: 'DoWhileStatement'; body: ExpressionStatement; test: ExpressionNode }
  | {
    type: 'ForStatement';
    init?: ExpressionStatement | ExpressionNode;
    test?: ExpressionNode;
    update?: ExpressionNode;
    body: ExpressionStatement;
  }
  | {
    type: 'ForOfInStatement';
    loopKind: 'in' | 'of';
    declKind?: 'var' | 'let' | 'const';
    binding: string;
    right: ExpressionNode;
    body: ExpressionStatement;
  }
  | { type: 'SwitchStatement'; discriminant: ExpressionNode; cases: SwitchCaseNode[] }
  | { type: 'BreakStatement' }
  | { type: 'ContinueStatement' }
  | { type: 'ReturnStatement'; argument?: ExpressionNode }
  | { type: 'ThrowStatement'; argument: ExpressionNode }
  | {
    type: 'TryStatement';
    block: ExpressionStatement[];
    handler?: { param?: string; body: ExpressionStatement[] };
    finalizer?: ExpressionStatement[];
  };

export interface VariableDeclarator {
  name: string;
  init?: ExpressionNode;
}

export interface SwitchCaseNode {
  test?: ExpressionNode;
  consequent: ExpressionStatement[];
}

export type AssignmentOperator = '=' | '+=' | '-=' | '*=' | '/=' | '%=';
export type LogicalOperator = '||' | '&&' | '??';
export type BinaryOperator =
  | '==' | '!=' | '===' | '!=='
  | '<' | '<=' | '>' | '>='
  | '<<' | '>>' | '>>>'
  | '+' | '-' | '*' | '/' | '%' | '**'
  | '|' | '^' | '&' | 'in';
export type UnaryOperator = '!' | '~' | '+' | '-' | 'typeof' | 'void';
export type UpdateOperator = '++' | '--';

export type ExpressionNode =
  | { type: 'Literal'; value: number | string | boolean | null | undefined }
  | { type: 'Identifier'; name: string }
  | { type: 'ArrayExpression'; elements: Array<ExpressionNode | undefined> }
  | { type: 'ObjectExpression'; properties: Array<{ key: string; value: ExpressionNode }> }
  | { type: 'FunctionExpression'; name?: string; params: string[]; body: ExpressionStatement[] }
  | { type: 'ArrowFunctionExpression'; params: string[]; body: ExpressionStatement[] | ExpressionNode }
  | { type: 'SequenceExpression'; expressions: ExpressionNode[] }
  | { type: 'AssignmentExpression'; operator: AssignmentOperator; left: ExpressionNode; right: ExpressionNode }
  | { type: 'ConditionalExpression'; test: ExpressionNode; consequent: ExpressionNode; alternate: ExpressionNode }
  | { type: 'LogicalExpression'; operator: LogicalOperator; left: ExpressionNode; right: ExpressionNode }
  | { type: 'BinaryExpression'; operator: BinaryOperator; left: ExpressionNode; right: ExpressionNode }
  | { type: 'UnaryExpression'; operator: UnaryOperator; argument: ExpressionNode }
  | { type: 'UpdateExpression'; operator: UpdateOperator; argument: ExpressionNode; prefix: boolean }
  | { type: 'MemberExpression'; object: ExpressionNode; property: ExpressionNode; computed: boolean }
  | { type: 'CallExpression'; callee: ExpressionNode; args: ExpressionNode[] }
  | { type: 'NewExpression'; callee: ExpressionNode; args: ExpressionNode[] };

export interface ExpressionProgram {
  body: ExpressionStatement[];
  declaresBmRt: boolean;
}

type TokenKind = 'number' | 'string' | 'ident' | 'punct' | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  numValue?: number;
  lineBreakBefore: boolean;
}

const MAX_TOKENS = 20_000;
const MAX_PARSE_DEPTH = 96;

const MULTI_CHAR_PUNCTS = [
  '>>>', '===', '!==',
  '<=', '>=', '==', '!=', '&&', '||', '??', '=>', '**',
  '++', '--', '+=', '-=', '*=', '/=', '%=', '<<', '>>',
];

const ASSIGNMENT_OPERATORS = new Set<string>(['=', '+=', '-=', '*=', '/=', '%=']);

function isIdentStart(code: number): boolean {
  return (
    code === 36 || // $
    code === 95 || // _
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code >= 0x80
  );
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isHexDigit(code: number): boolean {
  return isDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

function tokenizeExpression(source: string): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let pos = 0;
  let lineBreakBefore = false;

  const pushToken = (token: Token): void => {
    if (tokens.length >= MAX_TOKENS) {
      throw new Error('Expression exceeds maximum token limit.');
    }
    tokens.push(token);
  };

  while (pos < len) {
    const ch = source.charCodeAt(pos);

    if (ch === 32 || ch === 9 || ch === 11 || ch === 12 || ch === 0xa0 || ch === 0xfeff) {
      pos++;
      continue;
    }
    if (ch === 10 || ch === 13 || ch === 0x2028 || ch === 0x2029) {
      lineBreakBefore = true;
      pos++;
      continue;
    }

    // Line comment
    if (ch === 47 && pos + 1 < len && source.charCodeAt(pos + 1) === 47) {
      pos += 2;
      while (pos < len) {
        const c = source.charCodeAt(pos);

        if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
          break;
        }
        pos++;
      }
      continue;
    }

    // Block comment
    if (ch === 47 && pos + 1 < len && source.charCodeAt(pos + 1) === 42) {
      pos += 2;
      let closed = false;

      while (pos + 1 < len) {
        const c = source.charCodeAt(pos);

        if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
          lineBreakBefore = true;
        }
        if (c === 42 && source.charCodeAt(pos + 1) === 47) {
          pos += 2;
          closed = true;

          break;
        }
        pos++;
      }
      if (!closed) {
        throw new Error('Unterminated block comment in expression.');
      }
      continue;
    }

    // String literal
    if (ch === 39 || ch === 34) {
      const quote = ch;
      let value = '';
      let closed = false;

      pos++;
      while (pos < len) {
        const c = source.charCodeAt(pos);

        if (c === quote) {
          pos++;
          closed = true;

          break;
        }
        if (c === 92) {
          pos++;
          if (pos >= len) {
            throw new Error('Unterminated string escape in expression.');
          }
          const esc = source.charCodeAt(pos);

          pos++;
          switch (esc) {
            case 110:
              value += '\n';

              break;
            case 114:
              value += '\r';

              break;
            case 116:
              value += '\t';

              break;
            case 98:
              value += '\b';

              break;
            case 102:
              value += '\f';

              break;
            case 118:
              value += '\v';

              break;
            case 48:
              value += '\0';

              break;
            case 120: {
              const hex = source.slice(pos, pos + 2);

              if (hex.length !== 2 || !/^[0-9a-fA-F]{2}$/.test(hex)) {
                throw new Error('Invalid hex escape in expression.');
              }
              value += String.fromCharCode(parseInt(hex, 16));
              pos += 2;

              break;
            }
            case 117: {
              const hex = source.slice(pos, pos + 4);

              if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
                throw new Error('Invalid unicode escape in expression.');
              }
              value += String.fromCharCode(parseInt(hex, 16));
              pos += 4;

              break;
            }
            case 10:
            case 13:
              if (esc === 13 && pos < len && source.charCodeAt(pos) === 10) {
                pos++;
              }

              break;
            default:
              value += String.fromCharCode(esc);

              break;
          }
        } else {
          value += source[pos];
          pos++;
        }
      }
      if (!closed) {
        throw new Error('Unterminated string literal in expression.');
      }
      pushToken({ kind: 'string', value, lineBreakBefore });
      lineBreakBefore = false;
      continue;
    }

    // Number literal
    if (isDigit(ch) || (ch === 46 && pos + 1 < len && isDigit(source.charCodeAt(pos + 1)))) {
      const start = pos;

      if (ch === 48 && pos + 1 < len && (source.charCodeAt(pos + 1) === 120 || source.charCodeAt(pos + 1) === 88)) {
        pos += 2;
        while (pos < len && isHexDigit(source.charCodeAt(pos))) {
          pos++;
        }
        const raw = source.slice(start, pos);

        pushToken({ kind: 'number', value: raw, numValue: parseInt(raw, 16), lineBreakBefore });
        lineBreakBefore = false;
        continue;
      }

      while (pos < len && isDigit(source.charCodeAt(pos))) {
        pos++;
      }
      if (pos < len && source.charCodeAt(pos) === 46) {
        pos++;
        while (pos < len && isDigit(source.charCodeAt(pos))) {
          pos++;
        }
      }
      if (pos < len && (source.charCodeAt(pos) === 101 || source.charCodeAt(pos) === 69)) {
        pos++;
        if (pos < len && (source.charCodeAt(pos) === 43 || source.charCodeAt(pos) === 45)) {
          pos++;
        }
        const expStart = pos;

        while (pos < len && isDigit(source.charCodeAt(pos))) {
          pos++;
        }
        if (pos === expStart) {
          throw new Error('Invalid exponent in numeric literal.');
        }
      }
      const raw = source.slice(start, pos);

      pushToken({ kind: 'number', value: raw, numValue: Number(raw), lineBreakBefore });
      lineBreakBefore = false;
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = pos;

      pos++;
      while (pos < len && isIdentPart(source.charCodeAt(pos))) {
        pos++;
      }
      pushToken({ kind: 'ident', value: source.slice(start, pos), lineBreakBefore });
      lineBreakBefore = false;
      continue;
    }

    // Punctuation
    let matchedPunct: string | undefined;

    for (const candidate of MULTI_CHAR_PUNCTS) {
      if (source.startsWith(candidate, pos)) {
        matchedPunct = candidate;

        break;
      }
    }
    if (matchedPunct != null) {
      pos += matchedPunct.length;
      pushToken({ kind: 'punct', value: matchedPunct, lineBreakBefore });
      lineBreakBefore = false;
      continue;
    }

    const single = source[pos];

    if ('(){}[],.;:+-*/%<>=!&|^~?'.includes(single)) {
      pos++;
      pushToken({ kind: 'punct', value: single, lineBreakBefore });
      lineBreakBefore = false;
      continue;
    }

    throw new Error(`Unexpected character '${single}' in expression.`);
  }

  pushToken({ kind: 'eof', value: '', lineBreakBefore });

  return tokens;
}

class ExpressionParser {
  private readonly tokens: Token[];
  private cursor = 0;
  private depth = 0;
  public declaresBmRt = false;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    const idx = Math.min(this.cursor + offset, this.tokens.length - 1);

    return this.tokens[idx];
  }

  private consume(): Token {
    const tok = this.peek();

    if (this.cursor < this.tokens.length - 1) {
      this.cursor++;
    }

    return tok;
  }

  private isPunct(value: string, offset = 0): boolean {
    const tok = this.peek(offset);

    return tok.kind === 'punct' && tok.value === value;
  }

  private isKeyword(value: string, offset = 0): boolean {
    const tok = this.peek(offset);

    return tok.kind === 'ident' && tok.value === value;
  }

  private expectPunct(value: string): void {
    const tok = this.peek();

    if (tok.kind !== 'punct' || tok.value !== value) {
      throw new Error(`Expected '${value}', found '${tok.value || 'EOF'}'.`);
    }
    this.consume();
  }

  private expectIdent(): string {
    const tok = this.peek();

    if (tok.kind !== 'ident') {
      throw new Error(`Expected identifier, found '${tok.value || 'EOF'}'.`);
    }
    this.consume();

    return tok.value;
  }

  private consumeSemicolon(): void {
    if (this.isPunct(';')) {
      this.consume();

      return;
    }
    const next = this.peek();

    if (next.kind === 'eof' || next.lineBreakBefore || this.isPunct('}')) {
      return;
    }
    throw new Error(`Expected ';', found '${next.value}'.`);
  }

  private enterDepth(): void {
    this.depth++;
    if (this.depth > MAX_PARSE_DEPTH) {
      throw new Error('Expression exceeds maximum nesting depth.');
    }
  }

  private exitDepth(): void {
    this.depth--;
  }

  public parseProgram(): ExpressionProgram {
    const body: ExpressionStatement[] = [];

    while (this.peek().kind !== 'eof') {
      body.push(this.parseStatement());
    }

    return { body, declaresBmRt: this.declaresBmRt };
  }

  private parseBlock(): ExpressionStatement[] {
    this.expectPunct('{');
    const body: ExpressionStatement[] = [];

    while (!this.isPunct('}') && this.peek().kind !== 'eof') {
      body.push(this.parseStatement());
    }
    this.expectPunct('}');

    return body;
  }

  private parseStatement(): ExpressionStatement {
    this.enterDepth();
    try {
      if (this.isPunct(';')) {
        this.consume();

        return { type: 'EmptyStatement' };
      }
      if (this.isPunct('{')) {
        return { type: 'BlockStatement', body: this.parseBlock() };
      }
      if (this.isKeyword('var') || this.isKeyword('let') || this.isKeyword('const')) {
        const decl = this.parseVariableDeclaration(false);

        this.consumeSemicolon();

        return decl;
      }
      if (this.isKeyword('function')) {
        return this.parseFunctionDeclaration();
      }
      if (this.isKeyword('if')) {
        return this.parseIfStatement();
      }
      if (this.isKeyword('while')) {
        return this.parseWhileStatement();
      }
      if (this.isKeyword('do')) {
        return this.parseDoWhileStatement();
      }
      if (this.isKeyword('for')) {
        return this.parseForStatement();
      }
      if (this.isKeyword('switch')) {
        return this.parseSwitchStatement();
      }
      if (this.isKeyword('break')) {
        this.consume();
        this.consumeSemicolon();

        return { type: 'BreakStatement' };
      }
      if (this.isKeyword('continue')) {
        this.consume();
        this.consumeSemicolon();

        return { type: 'ContinueStatement' };
      }
      if (this.isKeyword('return')) {
        this.consume();
        const next = this.peek();
        let argument: ExpressionNode | undefined;

        if (!this.isPunct(';') && !this.isPunct('}') && next.kind !== 'eof' && !next.lineBreakBefore) {
          argument = this.parseExpression();
        }
        this.consumeSemicolon();

        return { type: 'ReturnStatement', ...(argument != null && { argument }) };
      }
      if (this.isKeyword('throw')) {
        this.consume();
        const argument = this.parseExpression();

        this.consumeSemicolon();

        return { type: 'ThrowStatement', argument };
      }
      if (this.isKeyword('try')) {
        return this.parseTryStatement();
      }

      const expression = this.parseExpression();

      this.consumeSemicolon();

      return { type: 'ExpressionStatement', expression };
    } finally {
      this.exitDepth();
    }
  }

  private parseVariableDeclaration(disallowIn: boolean): Extract<ExpressionStatement, { type: 'VariableDeclaration' }> {
    const kind = this.consume().value as 'var' | 'let' | 'const';
    const declarations: VariableDeclarator[] = [];

    for (;;) {
      const name = this.expectIdent();

      if (name === '$bm_rt') {
        this.declaresBmRt = true;
      }
      let init: ExpressionNode | undefined;

      if (this.isPunct('=')) {
        this.consume();
        init = this.parseAssignmentExpression(disallowIn);
      }
      declarations.push({ name, ...(init != null && { init }) });
      if (!this.isPunct(',')) {
        break;
      }
      this.consume();
    }

    return { type: 'VariableDeclaration', kind, declarations };
  }

  private parseFunctionDeclaration(): Extract<ExpressionStatement, { type: 'FunctionDeclaration' }> {
    this.consume(); // function
    const name = this.expectIdent();
    const params = this.parseParamList();
    const body = this.parseBlock();

    return { type: 'FunctionDeclaration', name, params, body };
  }

  private parseParamList(): string[] {
    this.expectPunct('(');
    const params: string[] = [];

    if (!this.isPunct(')')) {
      for (;;) {
        params.push(this.expectIdent());
        if (!this.isPunct(',')) {
          break;
        }
        this.consume();
        if (this.isPunct(')')) {
          break;
        }
      }
    }
    this.expectPunct(')');

    return params;
  }

  private parseIfStatement(): Extract<ExpressionStatement, { type: 'IfStatement' }> {
    this.consume(); // if
    this.expectPunct('(');
    const test = this.parseExpression();

    this.expectPunct(')');
    const consequent = this.parseStatement();
    let alternate: ExpressionStatement | undefined;

    if (this.isKeyword('else')) {
      this.consume();
      alternate = this.parseStatement();
    }

    return { type: 'IfStatement', test, consequent, ...(alternate != null && { alternate }) };
  }

  private parseWhileStatement(): Extract<ExpressionStatement, { type: 'WhileStatement' }> {
    this.consume(); // while
    this.expectPunct('(');
    const test = this.parseExpression();

    this.expectPunct(')');
    const body = this.parseStatement();

    return { type: 'WhileStatement', test, body };
  }

  private parseDoWhileStatement(): Extract<ExpressionStatement, { type: 'DoWhileStatement' }> {
    this.consume(); // do
    const body = this.parseStatement();

    if (!this.isKeyword('while')) {
      throw new Error('Expected while after do statement.');
    }
    this.consume();
    this.expectPunct('(');
    const test = this.parseExpression();

    this.expectPunct(')');
    this.consumeSemicolon();

    return { type: 'DoWhileStatement', body, test };
  }

  private parseForStatement(): ExpressionStatement {
    this.consume(); // for
    this.expectPunct('(');

    let init: ExpressionStatement | ExpressionNode | undefined;

    if (!this.isPunct(';')) {
      if (this.isKeyword('var') || this.isKeyword('let') || this.isKeyword('const')) {
        const decl = this.parseVariableDeclaration(true);

        if (
          decl.declarations.length === 1 &&
          decl.declarations[0].init == null &&
          (this.isKeyword('in') || this.isKeyword('of'))
        ) {
          const loopKind = this.consume().value as 'in' | 'of';
          const right = this.parseExpression();

          this.expectPunct(')');
          const body = this.parseStatement();

          return {
            type: 'ForOfInStatement',
            loopKind,
            declKind: decl.kind,
            binding: decl.declarations[0].name,
            right,
            body,
          };
        }
        init = decl;
      } else {
        const expr = this.parseExpression(true);

        if (expr.type === 'Identifier' && (this.isKeyword('in') || this.isKeyword('of'))) {
          const loopKind = this.consume().value as 'in' | 'of';
          const right = this.parseExpression();

          this.expectPunct(')');
          const body = this.parseStatement();

          return { type: 'ForOfInStatement', loopKind, binding: expr.name, right, body };
        }
        init = expr;
      }
    }

    this.expectPunct(';');
    const test = this.isPunct(';') ? undefined : this.parseExpression();

    this.expectPunct(';');
    const update = this.isPunct(')') ? undefined : this.parseExpression();

    this.expectPunct(')');
    const body = this.parseStatement();

    return {
      type: 'ForStatement',
      ...(init != null && { init }),
      ...(test != null && { test }),
      ...(update != null && { update }),
      body,
    };
  }

  private parseSwitchStatement(): Extract<ExpressionStatement, { type: 'SwitchStatement' }> {
    this.consume(); // switch
    this.expectPunct('(');
    const discriminant = this.parseExpression();

    this.expectPunct(')');
    this.expectPunct('{');
    const cases: SwitchCaseNode[] = [];

    while (!this.isPunct('}') && this.peek().kind !== 'eof') {
      let test: ExpressionNode | undefined;

      if (this.isKeyword('case')) {
        this.consume();
        test = this.parseExpression();
        this.expectPunct(':');
      } else if (this.isKeyword('default')) {
        this.consume();
        this.expectPunct(':');
      } else {
        throw new Error(`Expected 'case' or 'default' in switch, found '${this.peek().value}'.`);
      }

      const consequent: ExpressionStatement[] = [];

      while (!this.isKeyword('case') && !this.isKeyword('default') && !this.isPunct('}') && this.peek().kind !== 'eof') {
        consequent.push(this.parseStatement());
      }
      cases.push({ ...(test != null && { test }), consequent });
    }
    this.expectPunct('}');

    return { type: 'SwitchStatement', discriminant, cases };
  }

  private parseTryStatement(): Extract<ExpressionStatement, { type: 'TryStatement' }> {
    this.consume(); // try
    const block = this.parseBlock();
    let handler: { param?: string; body: ExpressionStatement[] } | undefined;
    let finalizer: ExpressionStatement[] | undefined;

    if (this.isKeyword('catch')) {
      this.consume();
      let param: string | undefined;

      if (this.isPunct('(')) {
        this.consume();
        param = this.expectIdent();
        this.expectPunct(')');
      }
      const body = this.parseBlock();

      handler = { ...(param != null && { param }), body };
    }

    if (this.isKeyword('finally')) {
      this.consume();
      finalizer = this.parseBlock();
    }

    if (handler == null && finalizer == null) {
      throw new Error('Try statement requires catch or finally.');
    }

    return {
      type: 'TryStatement',
      block,
      ...(handler != null && { handler }),
      ...(finalizer != null && { finalizer }),
    };
  }

  private parseExpression(disallowIn = false): ExpressionNode {
    const first = this.parseAssignmentExpression(disallowIn);

    if (!this.isPunct(',')) {
      return first;
    }
    const expressions: ExpressionNode[] = [first];

    while (this.isPunct(',')) {
      this.consume();
      expressions.push(this.parseAssignmentExpression(disallowIn));
    }

    return { type: 'SequenceExpression', expressions };
  }

  private tryParseArrowFunction(): ExpressionNode | undefined {
    const saved = this.cursor;

    // Single-identifier arrow: `x => ...`
    if (this.peek().kind === 'ident' && this.isPunct('=>', 1) && !this.peek(1).lineBreakBefore) {
      const param = this.consume().value;

      this.consume(); // =>

      return this.finishArrowFunction([param]);
    }

    // Parenthesized params: `(a, b) => ...` or `() => ...`
    if (this.isPunct('(')) {
      this.consume();
      const params: string[] = [];
      let valid = true;

      if (!this.isPunct(')')) {
        for (;;) {
          if (this.peek().kind !== 'ident') {
            valid = false;

            break;
          }
          params.push(this.consume().value);
          if (this.isPunct(',')) {
            this.consume();
            if (this.isPunct(')')) {
              break;
            }
          } else {
            break;
          }
        }
      }

      if (valid && this.isPunct(')')) {
        this.consume();
        if (this.isPunct('=>') && !this.peek().lineBreakBefore) {
          this.consume();

          return this.finishArrowFunction(params);
        }
      }
      this.cursor = saved;
    }

    return undefined;
  }

  private finishArrowFunction(params: string[]): ExpressionNode {
    if (this.isPunct('{')) {
      return { type: 'ArrowFunctionExpression', params, body: this.parseBlock() };
    }

    return { type: 'ArrowFunctionExpression', params, body: this.parseAssignmentExpression(false) };
  }

  private parseAssignmentExpression(disallowIn: boolean): ExpressionNode {
    this.enterDepth();
    try {
      const arrow = this.tryParseArrowFunction();

      if (arrow != null) {
        return arrow;
      }

      const left = this.parseConditionalExpression(disallowIn);
      const tok = this.peek();

      if (tok.kind === 'punct' && ASSIGNMENT_OPERATORS.has(tok.value)) {
        if (left.type !== 'Identifier' && left.type !== 'MemberExpression') {
          throw new Error('Invalid left-hand side in assignment.');
        }
        const operator = this.consume().value as AssignmentOperator;
        const right = this.parseAssignmentExpression(disallowIn);

        return { type: 'AssignmentExpression', operator, left, right };
      }

      return left;
    } finally {
      this.exitDepth();
    }
  }

  private parseConditionalExpression(disallowIn: boolean): ExpressionNode {
    const test = this.parseLogicalOrExpression(disallowIn);

    if (!this.isPunct('?')) {
      return test;
    }
    this.consume();
    const consequent = this.parseAssignmentExpression(false);

    this.expectPunct(':');
    const alternate = this.parseAssignmentExpression(disallowIn);

    return { type: 'ConditionalExpression', test, consequent, alternate };
  }

  private parseLogicalOrExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseLogicalAndExpression(disallowIn);

    while (this.isPunct('||') || this.isPunct('??')) {
      const operator = this.consume().value as LogicalOperator;
      const right = this.parseLogicalAndExpression(disallowIn);

      left = { type: 'LogicalExpression', operator, left, right };
    }

    return left;
  }

  private parseLogicalAndExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseBitwiseOrExpression(disallowIn);

    while (this.isPunct('&&')) {
      this.consume();
      const right = this.parseBitwiseOrExpression(disallowIn);

      left = { type: 'LogicalExpression', operator: '&&', left, right };
    }

    return left;
  }

  private parseBitwiseOrExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseBitwiseXorExpression(disallowIn);

    while (this.isPunct('|')) {
      this.consume();
      const right = this.parseBitwiseXorExpression(disallowIn);

      left = { type: 'BinaryExpression', operator: '|', left, right };
    }

    return left;
  }

  private parseBitwiseXorExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseBitwiseAndExpression(disallowIn);

    while (this.isPunct('^')) {
      this.consume();
      const right = this.parseBitwiseAndExpression(disallowIn);

      left = { type: 'BinaryExpression', operator: '^', left, right };
    }

    return left;
  }

  private parseBitwiseAndExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseEqualityExpression(disallowIn);

    while (this.isPunct('&')) {
      this.consume();
      const right = this.parseEqualityExpression(disallowIn);

      left = { type: 'BinaryExpression', operator: '&', left, right };
    }

    return left;
  }

  private parseEqualityExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseRelationalExpression(disallowIn);

    while (this.isPunct('==') || this.isPunct('!=') || this.isPunct('===') || this.isPunct('!==')) {
      const operator = this.consume().value as BinaryOperator;
      const right = this.parseRelationalExpression(disallowIn);

      left = { type: 'BinaryExpression', operator, left, right };
    }

    return left;
  }

  private parseRelationalExpression(disallowIn: boolean): ExpressionNode {
    let left = this.parseShiftExpression();

    while (
      this.isPunct('<') ||
      this.isPunct('<=') ||
      this.isPunct('>') ||
      this.isPunct('>=') ||
      (!disallowIn && this.isKeyword('in'))
    ) {
      const operator = this.consume().value as BinaryOperator;
      const right = this.parseShiftExpression();

      left = { type: 'BinaryExpression', operator, left, right };
    }

    return left;
  }

  private parseShiftExpression(): ExpressionNode {
    let left = this.parseAdditiveExpression();

    while (this.isPunct('<<') || this.isPunct('>>') || this.isPunct('>>>')) {
      const operator = this.consume().value as BinaryOperator;
      const right = this.parseAdditiveExpression();

      left = { type: 'BinaryExpression', operator, left, right };
    }

    return left;
  }

  private parseAdditiveExpression(): ExpressionNode {
    let left = this.parseMultiplicativeExpression();

    while (this.isPunct('+') || this.isPunct('-')) {
      const operator = this.consume().value as BinaryOperator;
      const right = this.parseMultiplicativeExpression();

      left = { type: 'BinaryExpression', operator, left, right };
    }

    return left;
  }

  private parseMultiplicativeExpression(): ExpressionNode {
    let left = this.parseExponentiationExpression();

    while (this.isPunct('*') || this.isPunct('/') || this.isPunct('%')) {
      const operator = this.consume().value as BinaryOperator;
      const right = this.parseExponentiationExpression();

      left = { type: 'BinaryExpression', operator, left, right };
    }

    return left;
  }

  private parseExponentiationExpression(): ExpressionNode {
    const left = this.parseUnaryExpression();

    if (this.isPunct('**')) {
      this.consume();
      const right = this.parseExponentiationExpression();

      return { type: 'BinaryExpression', operator: '**', left, right };
    }

    return left;
  }

  private parseUnaryExpression(): ExpressionNode {
    if (this.isPunct('++') || this.isPunct('--')) {
      const operator = this.consume().value as UpdateOperator;
      const argument = this.parseUnaryExpression();

      return { type: 'UpdateExpression', operator, argument, prefix: true };
    }
    if (
      this.isPunct('!') ||
      this.isPunct('~') ||
      this.isPunct('+') ||
      this.isPunct('-') ||
      this.isKeyword('typeof') ||
      this.isKeyword('void')
    ) {
      const operator = this.consume().value as UnaryOperator;
      const argument = this.parseUnaryExpression();

      return { type: 'UnaryExpression', operator, argument };
    }

    return this.parsePostfixExpression();
  }

  private parsePostfixExpression(): ExpressionNode {
    const expr = this.parseLeftHandSideExpression();
    const next = this.peek();

    if (!next.lineBreakBefore && (this.isPunct('++') || this.isPunct('--'))) {
      const operator = this.consume().value as UpdateOperator;

      return { type: 'UpdateExpression', operator, argument: expr, prefix: false };
    }

    return expr;
  }

  private parseLeftHandSideExpression(): ExpressionNode {
    let expr: ExpressionNode;

    if (this.isKeyword('new')) {
      this.consume();
      const callee = this.parseMemberChain(this.parsePrimaryExpression(), false);
      const args = this.isPunct('(') ? this.parseArguments() : [];

      expr = { type: 'NewExpression', callee, args };
    } else {
      expr = this.parsePrimaryExpression();
    }

    return this.parseMemberChain(expr, true);
  }

  private parseMemberChain(base: ExpressionNode, allowCalls: boolean): ExpressionNode {
    let expr = base;

    for (;;) {
      if (this.isPunct('.')) {
        this.consume();
        const propName = this.expectIdent();

        expr = {
          type: 'MemberExpression',
          object: expr,
          property: { type: 'Identifier', name: propName },
          computed: false,
        };
      } else if (this.isPunct('[')) {
        this.consume();
        const property = this.parseExpression();

        this.expectPunct(']');
        expr = { type: 'MemberExpression', object: expr, property, computed: true };
      } else if (allowCalls && this.isPunct('(')) {
        const args = this.parseArguments();

        expr = { type: 'CallExpression', callee: expr, args };
      } else {
        break;
      }
    }

    return expr;
  }

  private parseArguments(): ExpressionNode[] {
    this.expectPunct('(');
    const args: ExpressionNode[] = [];

    if (!this.isPunct(')')) {
      for (;;) {
        args.push(this.parseAssignmentExpression(false));
        if (!this.isPunct(',')) {
          break;
        }
        this.consume();
        if (this.isPunct(')')) {
          break;
        }
      }
    }
    this.expectPunct(')');

    return args;
  }

  private parsePrimaryExpression(): ExpressionNode {
    const tok = this.peek();

    if (tok.kind === 'number') {
      this.consume();

      return { type: 'Literal', value: tok.numValue ?? Number(tok.value) };
    }
    if (tok.kind === 'string') {
      this.consume();

      return { type: 'Literal', value: tok.value };
    }
    if (tok.kind === 'ident') {
      if (tok.value === 'true') {
        this.consume();

        return { type: 'Literal', value: true };
      }
      if (tok.value === 'false') {
        this.consume();

        return { type: 'Literal', value: false };
      }
      if (tok.value === 'null') {
        this.consume();

        return { type: 'Literal', value: null };
      }
      if (tok.value === 'undefined') {
        this.consume();

        return { type: 'Literal', value: undefined };
      }
      if (tok.value === 'function') {
        this.consume();
        let name: string | undefined;

        if (this.peek().kind === 'ident') {
          name = this.consume().value;
        }
        const params = this.parseParamList();
        const body = this.parseBlock();

        return { type: 'FunctionExpression', ...(name != null && { name }), params, body };
      }
      this.consume();

      return { type: 'Identifier', name: tok.value };
    }

    if (this.isPunct('(')) {
      this.consume();
      const expr = this.parseExpression();

      this.expectPunct(')');

      return expr;
    }

    if (this.isPunct('[')) {
      this.consume();
      const elements: Array<ExpressionNode | undefined> = [];

      while (!this.isPunct(']') && this.peek().kind !== 'eof') {
        if (this.isPunct(',')) {
          elements.push(undefined);
          this.consume();
          continue;
        }
        elements.push(this.parseAssignmentExpression(false));
        if (this.isPunct(',')) {
          this.consume();
        } else {
          break;
        }
      }
      this.expectPunct(']');

      return { type: 'ArrayExpression', elements };
    }

    if (this.isPunct('{')) {
      this.consume();
      const properties: Array<{ key: string; value: ExpressionNode }> = [];

      while (!this.isPunct('}') && this.peek().kind !== 'eof') {
        const keyTok = this.peek();
        let key: string;

        if (keyTok.kind === 'ident' || keyTok.kind === 'string' || keyTok.kind === 'number') {
          this.consume();
          key = keyTok.value;
        } else {
          throw new Error(`Unexpected object property key '${keyTok.value}'.`);
        }
        if (this.isPunct(':')) {
          this.consume();
          const value = this.parseAssignmentExpression(false);

          properties.push({ key, value });
        } else if (keyTok.kind === 'ident') {
          // ES6 shorthand `{ x }`
          properties.push({ key, value: { type: 'Identifier', name: key } });
        } else {
          throw new Error(`Expected ':' after property '${key}'.`);
        }
        if (this.isPunct(',')) {
          this.consume();
        } else {
          break;
        }
      }
      this.expectPunct('}');

      return { type: 'ObjectExpression', properties };
    }

    throw new Error(`Unexpected token '${tok.value || 'EOF'}' in expression.`);
  }
}

/** Parses an After Effects / Bodymovin JavaScript expression into a sandboxed AST. */
export function parseExpressionAST(source: string): ExpressionProgram {
  const tokens = tokenizeExpression(source);
  const parser = new ExpressionParser(tokens);

  return parser.parseProgram();
}
