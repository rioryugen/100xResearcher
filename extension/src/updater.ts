import * as vscode from 'vscode';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const REPO = 'rioryugen/100xResearcher';
const FILE_PATTERN = /^[A-Za-z0-9._-]+\.vsix$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATE_KEY = 'researcher100x.lastUpdateCheck';

interface Release {
  version: string;
  file: string;
  download: () => Promise<Buffer>;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) { return d; }
  }
  return 0;
}

interface Session { token?: string; account?: string; }

async function githubSession(mode: 'silent' | 'prompt' | 'choose'): Promise<Session> {
  const options: vscode.AuthenticationGetSessionOptions = mode === 'silent' ? { silent: true }
    : mode === 'prompt' ? { createIfNone: true } : { createIfNone: true, clearSessionPreference: true };
  try {
    const session = await vscode.authentication.getSession('github', ['repo'], options);
    return { token: session?.accessToken, account: session?.account.label };
  } catch {
    return {}; // the user closed the sign-in
  }
}

// The repository is public, so the anonymous call is tried first; a private one answers 404/401/403, which is the cue to use (or ask for) a GitHub login.
async function latest(allowPrompt: boolean, chooseAccount = false): Promise<Release> {
  let session: Session = chooseAccount ? await githubSession('choose') : {};
  const call = (t?: string) => fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    signal: AbortSignal.timeout(15000),
  });
  const denied = (r: Response) => [401, 403, 404].includes(r.status);
  let response = await call(session.token);
  if (denied(response) && !session.token) {
    session = await githubSession('silent');
    if (session.token) { response = await call(session.token); }
  }
  if (denied(response) && allowPrompt) {
    // no account yet: sign in; an account without access: let the user pick another one
    session = await githubSession(session.token ? 'choose' : 'prompt');
    if (session.token) { response = await call(session.token); }
  }
  if (!response.ok) {
    const who = session.account ? ` for GitHub account "${session.account}", which needs access to ${REPO}` : ' (not signed in to GitHub)';
    throw new Error(`GitHub releases answered ${response.status}${denied(response) ? who : ''}`);
  }
  const token = session.token;
  const release: any = await response.json();
  const asset = (release.assets ?? []).find((a: any) => FILE_PATTERN.test(a.name));
  if (!asset) { throw new Error(`release ${release.tag_name} has no .vsix asset`); }
  const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  return {
    version: String(release.tag_name).replace(/^v/, ''),
    file: asset.name,
    download: async () => {
      const r = await fetch(asset.url, { headers: { Accept: 'application/octet-stream', ...auth }, signal: AbortSignal.timeout(120000) });
      if (!r.ok) { throw new Error(`download answered ${r.status}`); }
      return Buffer.from(await r.arrayBuffer());
    },
  };
}

export class Updater {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  /** Version of a newer release found by the last check, if any. */
  available?: string;

  constructor(private readonly context: vscode.ExtensionContext) {}

  lastChecked(): string {
    const last = this.context.globalState.get<number>(STATE_KEY, 0);
    return last ? `last checked ${new Date(last).toLocaleString()}` : 'never checked';
  }

  private installed(): string {
    return this.context.extension.packageJSON.version;
  }

  private mode(): string {
    return vscode.workspace.getConfiguration('researcher100x').get<string>('autoUpdate', 'prompt');
  }

  async maybeCheck(): Promise<void> {
    const last = this.context.globalState.get<number>(STATE_KEY, 0);
    if (this.mode() === 'off' || Date.now() - last < DAY_MS) { return; }
    await this.check(false).catch(() => undefined);
  }

  async check(manual: boolean, chooseAccount = false): Promise<void> {
    let release: Release;
    try {
      release = await latest(manual, chooseAccount);
    } catch (error) {
      if (manual) { void vscode.window.showWarningMessage(`100xResearcher: could not check for updates. ${(error as Error).message}`); }
      return;
    }
    await this.context.globalState.update(STATE_KEY, Date.now());
    const newer = compareVersions(release.version, this.installed()) > 0;
    this.available = newer ? release.version : undefined;
    this.emitter.fire();
    if (!newer) {
      if (manual) { void vscode.window.showInformationMessage(`100xResearcher ${this.installed()} is up to date.`); }
      return;
    }
    if (this.mode() === 'prompt' || manual) {
      const choice = await vscode.window.showInformationMessage(`100xResearcher ${release.version} is available.`, 'Install', 'Later');
      if (choice !== 'Install') { return; }
    }
    const folder = this.context.globalStorageUri.fsPath;
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, release.file);
    await fs.writeFile(file, await release.download());
    await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    const choice = await vscode.window.showInformationMessage(`100xResearcher was updated to ${release.version}. Reload the window to start using it.`, 'Reload Window');
    if (choice === 'Reload Window') { await vscode.commands.executeCommand('workbench.action.reloadWindow'); }
  }
}
