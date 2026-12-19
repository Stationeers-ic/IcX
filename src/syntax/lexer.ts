export type TokenType = "number" | "string" | "identifier" | "operator" | "punctuation" | "eof";

export interface Token {
  type: TokenType;
  value: string;
  start: number;
  end: number;
}

const multiOperators = ["==", "!=", ">=", "<=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "<<", ">>"];
const singleOperators = new Set(["+", "-", "*", "/", "%", ">", "<", "=", "!", "~", "&", "|", "^"]);
const punctuation = new Set(["(", ")", "[", "]", ".", ",", ";"]);

export class Lexer {
  private offset = 0;
  private readonly tokens: Token[] = [];

  constructor(private readonly source: string) {}

  tokenize(): Token[] {
    while (this.offset < this.source.length) {
      const char = this.source[this.offset]!;
      if (/\s/.test(char)) {
        this.offset++;
        continue;
      }
      const start = this.offset;
      if (/\d/.test(char) || (char === "." && /\d/.test(this.source[this.offset + 1] ?? ""))) {
        this.readNumber();
        continue;
      }
      if (char === "$" || (char === "%" && /[01]/.test(this.source[this.offset + 1] ?? ""))) {
        this.readBasedNumber();
        continue;
      }
      if (char === '"' || char === "'") {
        this.readString(char);
        continue;
      }
      if (/[A-Za-z_]/.test(char)) {
        this.offset++;
        while (/[A-Za-z0-9_]/.test(this.source[this.offset] ?? "")) this.offset++;
        this.push("identifier", start);
        continue;
      }
      const pair = this.source.slice(this.offset, this.offset + 2);
      if (multiOperators.includes(pair)) {
        this.offset += 2;
        this.push("operator", start);
        continue;
      }
      if (singleOperators.has(char)) {
        this.offset++;
        this.push("operator", start);
        continue;
      }
      if (punctuation.has(char)) {
        this.offset++;
        this.push("punctuation", start);
        continue;
      }
      this.offset++;
      this.push("operator", start);
    }
    this.tokens.push({ type: "eof", value: "", start: this.source.length, end: this.source.length });
    return this.tokens;
  }

  private readNumber(): void {
    const start = this.offset;
    const match = this.source.slice(this.offset).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
    this.offset += match?.[0].length ?? 1;
    this.push("number", start);
  }

  private readBasedNumber(): void {
    const start = this.offset;
    this.offset++;
    while (/[A-Fa-f0-9_]/.test(this.source[this.offset] ?? "")) this.offset++;
    this.push("number", start);
  }

  private readString(quote: string): void {
    const start = this.offset;
    this.offset++;
    while (this.offset < this.source.length) {
      const char = this.source[this.offset]!;
      this.offset++;
      if (char === "\\") {
        this.offset++;
        continue;
      }
      if (char === quote) break;
    }
    this.push("string", start);
  }

  private push(type: TokenType, start: number): void {
    this.tokens.push({ type, value: this.source.slice(start, this.offset), start, end: this.offset });
  }
}
