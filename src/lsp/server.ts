#!/usr/bin/env node
import {
  createConnection,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
  type InitializeParams,
  type InitializeResult,
} from "vscode-languageserver/node";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile, type CompileResult } from "../compiler";
import { loadIcxEnvironmentForFile } from "../environment";
import {
  codeActions,
  completions,
  definition,
  documentSymbols,
  formatting,
  hover,
  references,
  rename,
  semanticTokens,
  semanticTokensLegend,
  toLspDiagnostics,
} from "./providers";
import { normalizeIc10Locale, type Ic10Locale } from "./ic10-shared";

const connection = createConnection(ProposedFeatures.all);
let locale: Ic10Locale = "en";
const documents = new TextDocuments(TextDocument);
const cache = new Map<string, { version: number; result: Promise<CompileResult> }>();

function getResult(document: TextDocument): Promise<CompileResult> {
  const cached = cache.get(document.uri);
  if (cached?.version === document.version) return cached.result;
  const sourcePath = document.uri.startsWith("file:") ? fileURLToPath(document.uri) : undefined;
  const environment = sourcePath ? loadIcxEnvironmentForFile(sourcePath) : undefined;
  const sourceName = sourcePath ? path.basename(sourcePath, path.extname(sourcePath)) : undefined;
  const result = compile(document.getText(), {
    environment,
    sourceName,
    locale,
  });
  cache.set(document.uri, { version: document.version, result });
  return result;
}

connection.onInitialize((params: InitializeParams): InitializeResult => {
  locale = normalizeIc10Locale(
    (params.initializationOptions as { locale?: string } | undefined)?.locale ?? params.locale,
  );
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      completionProvider: {
        triggerCharacters: [".", " "],
        resolveProvider: false,
      },
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentSymbolProvider: true,
      renameProvider: { prepareProvider: false },
      documentFormattingProvider: true,
      codeActionProvider: true,
      semanticTokensProvider: { legend: semanticTokensLegend, full: true },
    },
    serverInfo: { name: "IcX Language Server", version: "0.2.1" },
  };
});

documents.onDidChangeContent(async ({ document }) => {
  const result = await getResult(document);
  if (cache.get(document.uri)?.version !== document.version) return;
  await connection.sendDiagnostics({
    uri: document.uri,
    diagnostics: toLspDiagnostics(document, result),
  });
});

documents.onDidClose(({ document }) => {
  cache.delete(document.uri);
  void connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

connection.onDidChangeWatchedFiles(async () => {
  for (const document of documents.all()) {
    cache.delete(document.uri);
    const result = await getResult(document);
    await connection.sendDiagnostics({
      uri: document.uri,
      diagnostics: toLspDiagnostics(document, result),
    });
  }
});

connection.onCompletion(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? completions(document, params.position, await getResult(document), locale) : [];
});

connection.onHover(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? (hover(document, params.position, await getResult(document), locale) ?? null) : null;
});

connection.onDefinition(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? (definition(document, params.position, await getResult(document)) ?? null) : null;
});

connection.onReferences(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document
    ? references(document, params.position, await getResult(document), params.context.includeDeclaration)
    : [];
});

connection.onRenameRequest(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? (rename(document, params.position, params.newName, await getResult(document)) ?? null) : null;
});

connection.onDocumentSymbol(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? documentSymbols(document, await getResult(document)) : [];
});

connection.onDocumentFormatting(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? formatting(document, await getResult(document), params.options) : [];
});

connection.onCodeAction(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? codeActions(document, await getResult(document), params.range, locale) : [];
});

connection.languages.semanticTokens.on(async (params) => {
  const document = documents.get(params.textDocument.uri);
  return document ? semanticTokens(document, await getResult(document)) : { data: [] };
});

connection.onRequest("icx/compile", async (params: { textDocument: { uri: string } }) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) return { outputs: [], diagnostics: [] };
  const result = await getResult(document);
  return {
    outputs: result.outputs.map((output) => ({
      name: output.name,
      fileName: output.fileName,
      code: output.code,
      sourceMap: output.sourceMap,
      consoleEvents: output.consoleEvents,
      memUsage: output.memUsage,
    })),
    diagnostics: toLspDiagnostics(document, result),
  };
});

connection.onShutdown(() => cache.clear());
documents.listen(connection);
connection.listen();
