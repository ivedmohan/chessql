import { describe, it, expect } from "vitest";
import { parse } from "../src/chessql.js";

describe("parse", () => {
  it("show tables", () => expect(parse("SHOW TABLES;")).toEqual({ kind: "show" }));
  it("insert", () => expect(parse("INSERT INTO lichess (name, data) VALUES ('todo', 'buy milk')")).toEqual({ kind: "insert", explain: false, name: "todo", data: "buy milk", passphrase: undefined }));
  it("insert with encrypt and escaped quote", () => expect(parse("insert into lichess(name,data) values('s', 'it''s secret') encrypt with 'pw'")).toMatchObject({ kind: "insert", name: "s", data: "it's secret", passphrase: "pw" }));
  it("explain insert", () => expect(parse("EXPLAIN INSERT INTO lichess (name, data) VALUES ('a', 'b')")).toMatchObject({ kind: "insert", explain: true }));
  it("select", () => expect(parse("SELECT data FROM lichess WHERE name = 'todo'")).toEqual({ kind: "select", name: "todo", passphrase: undefined }));
  it("select decrypt", () => expect(parse("SELECT * FROM lichess WHERE name='s' DECRYPT WITH 'pw'")).toEqual({ kind: "select", name: "s", passphrase: "pw" }));
  it("delete", () => expect(parse("DELETE FROM lichess WHERE name = 'todo'")).toEqual({ kind: "delete", name: "todo" }));
  it("rejects junk", () => expect(() => parse("DROP TABLE lichess")).toThrow());
});
