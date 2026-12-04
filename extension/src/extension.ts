import * as vscode from 'vscode';
import { Updater } from './updater';

export function activate(context: vscode.ExtensionContext): void {
  const updater = new Updater(context);
  const changed = new vscode.EventEmitter<void>();
  const server = vscode.Uri.joinPath(context.extensionUri, 'server', 'server.py').fsPath;
  const version = context.extension.packageJSON.version as string;

  context.subscriptions.push(
    changed,
    // The gateway (arXiv, OpenAlex, Semantic Scholar, Hugging Face papers) runs through uv, which installs its pinned dependencies on first start.
    vscode.lm.registerMcpServerDefinitionProvider('researcher100x.papers', {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => [
        new vscode.McpStdioServerDefinition('100xResearcher', 'uv', ['run', '--script', server], {}, version),
      ],
    }),
    vscode.commands.registerCommand('researcher100x.checkForUpdates', () => updater.check(true)),
  );

  void updater.maybeCheck();
}

export function deactivate(): void {}
