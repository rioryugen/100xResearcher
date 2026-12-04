import * as vscode from 'vscode';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Updater } from './updater';

const RELEASES = 'https://github.com/rioryugen/100xResearcher/releases';

export function activate(context: vscode.ExtensionContext): void {
  const updater = new Updater(context);
  const changed = new vscode.EventEmitter<void>();
  const server = vscode.Uri.joinPath(context.extensionUri, 'server', 'server.py').fsPath;
  const version = context.extension.packageJSON.version as string;

  const status = vscode.window.createStatusBarItem('researcher100x.status', vscode.StatusBarAlignment.Right, 100);
  status.name = '100xResearcher';
  status.command = 'researcher100x.menu';
  const refresh = () => {
    const update = updater.available;
    status.text = update ? '$(cloud-download) 100x' : '$(library) 100x';
    status.backgroundColor = update ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    status.tooltip = update ? `100xResearcher ${version}: update ${update} available. Click for options.` : `100xResearcher ${version}. Click for options.`;
  };
  refresh();
  status.show();

  const menu = async () => {
    const update = updater.available;
    const mode = vscode.workspace.getConfiguration('researcher100x').get<string>('autoUpdate', 'prompt');
    const pick = await vscode.window.showQuickPick([
      { label: `$(library) 100xResearcher ${version}`, description: update ? `update ${update} available` : 'up to date', id: 'none' },
      { label: update ? `$(cloud-download) Install ${update}` : '$(sync) Check for updates', description: updater.lastChecked(), id: 'check' },
      { label: '$(account) Use another GitHub account for updates', id: 'account' },
      { label: '$(server) MCP servers', description: 'start, stop, show output', id: 'servers' },
      { label: '$(gear) Auto-update', description: mode, id: 'mode' },
      { label: '$(trash) Clear result cache', id: 'cache' },
      { label: '$(link-external) Releases', id: 'releases' },
    ], { title: '100xResearcher', placeHolder: 'Version, updates, gateway' });
    switch (pick?.id) {
      case 'check': await updater.check(true); break;
      case 'account': await updater.check(true, true); break;
      case 'servers': await vscode.commands.executeCommand('workbench.mcp.listServer'); break;
      case 'mode': await pickMode(mode); break;
      case 'cache': await clearCache(); break;
      case 'releases': await vscode.env.openExternal(vscode.Uri.parse(RELEASES)); break;
    }
  };

  context.subscriptions.push(
    changed, status, updater.onDidChange(refresh),
    // The gateway (arXiv, OpenAlex, Semantic Scholar, Hugging Face papers) runs through uv, which installs its pinned dependencies on first start.
    vscode.lm.registerMcpServerDefinitionProvider('researcher100x.papers', {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => [
        new vscode.McpStdioServerDefinition('100xResearcher', 'uv', ['run', '--script', server], {}, version),
      ],
    }),
    vscode.commands.registerCommand('researcher100x.menu', menu),
    vscode.commands.registerCommand('researcher100x.checkForUpdates', () => updater.check(true)),
    vscode.commands.registerCommand('researcher100x.chooseAccount', () => updater.check(true, true)),
  );

  void updater.maybeCheck();
}

async function pickMode(current: string): Promise<void> {
  const choice = await vscode.window.showQuickPick(['prompt', 'auto', 'off'].map((m) => ({ label: m, description: m === current ? 'current' : '' })), { title: 'Auto-update' });
  if (choice) { await vscode.workspace.getConfiguration('researcher100x').update('autoUpdate', choice.label, vscode.ConfigurationTarget.Global); }
}

async function clearCache(): Promise<void> {
  const dir = process.env.RESEARCH_MCP_CACHE || path.join(os.homedir(), '.100xresearcher', 'cache');
  await fs.rm(dir, { recursive: true, force: true });
  void vscode.window.showInformationMessage('100xResearcher: result cache cleared.');
}

export function deactivate(): void {}
