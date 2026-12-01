import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export function environment({ emulator = false, apiUrl } = {}) {
  const url = new URL(apiUrl ?? (emulator
    ? "http://127.0.0.1:5001/troy-6c65c/europe-west2/creatorApi/api/creator/v1"
    : "https://playtroy.com/api/creator/v1"));
  if (url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/api/creator/v1")) throw new Error("Choose a Creator API base URL without credentials, query or fragment.");
  const local = ["127.0.0.1", "localhost", "[::1]", "umii.local"].includes(url.hostname);
  if (emulator ? !local || !["https:", "http:"].includes(url.protocol) : url.href !== "https://playtroy.com/api/creator/v1") {
    throw new Error("Production uses https://playtroy.com/api/creator/v1. Local URLs require --emulator.");
  }
  return { base: url.href, name: emulator ? "emulator" : "production", key: `${emulator ? "emulator" : "production"}-${createHash("sha256").update(url.href).digest("hex").slice(0, 24)}` };
}

async function regular(file, directory = false) {
  const stat = await lstat(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw new Error("Credential storage cannot use links or special files.");
}
async function secure(file, directory) {
  await regular(file, directory);
  if (process.platform !== "win32") { await chmod(file, directory ? 0o700 : 0o600); return; }
  // Constant command; the path is JSON on stdin, never interpolated into code.
  // This sets an account-private ACL without changing execution policy.
  const script = `$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'); $p=($input | Out-String | ConvertFrom-Json); $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User;
    $acl=Get-Acl -LiteralPath $p.path; $existing=@($acl.Access);
    if ($acl.AreAccessRulesProtected -and $existing.Count -eq 1 -and $existing[0].IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value -and $existing[0].AccessControlType -eq 'Allow' -and $existing[0].FileSystemRights -eq 'FullControl') { exit 0 }
    $acl.SetAccessRuleProtection($true,$false); foreach($old in @($acl.Access)) { $acl.RemoveAccessRuleSpecific($old) }
    if ($p.directory) { $rule=New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow') }
    else { $rule=New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow') }
    $acl.AddAccessRule($rule); Set-Acl -LiteralPath $p.path -AclObject $acl;
    $check=Get-Acl -LiteralPath $p.path; if (!$check.AreAccessRulesProtected) { throw 'Unprotected credential storage' }
    foreach($entry in $check.Access) { if ($entry.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or $entry.AccessControlType -ne 'Allow') { throw 'Unexpected credential ACL' } }`;
  try { execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    input: JSON.stringify({ path: file, directory }), encoding: "utf8", windowsHide: true, timeout: 15000, stdio: ["pipe", "pipe", "pipe"],
  }); } catch (cause) { throw new Error("Cannot enforce account-private Windows credential permissions.", { cause }); }
}

export class ConfigStore {
  constructor(env, root = process.env.TROY_CONFIG_HOME ?? path.join(homedir(), ".config", "troy", "creator")) {
    this.root = path.resolve(root); this.env = env; this.file = path.join(this.root, `${env.key}.json`);
  }
  async prepare() {
    // Refuse repositories (including worktrees) and existing symlink ancestors.
    let current = this.root;
    while (true) {
      for (const item of [current, path.join(current, ".git")]) {
        try {
          const stat = await lstat(item);
          if (item.endsWith(`${path.sep}.git`)) throw new Error("Store terminal credentials outside repositories.");
          if (stat.isSymbolicLink()) throw new Error("Credential directory ancestors cannot be symlinks.");
        } catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      const parent = path.dirname(current); if (parent === current) break; current = parent;
    }
    await mkdir(this.root, { recursive: true, mode: 0o700 }); await secure(this.root, true);
  }
  async read() {
    await this.prepare();
    try {
      await secure(this.file, false);
      const value = JSON.parse(await readFile(this.file, "utf8"));
      if (value.base !== this.env.base || value.environment !== this.env.name || !/^[A-Za-z0-9_-]{43}$/.test(value.token ?? "")
        || !/^[A-Za-z0-9_-]{1,128}$/.test(value.uid ?? "") || !/^[a-f0-9]{64}$/.test(value.sessionId ?? "")) throw new Error("Invalid terminal credential file. Run auth login.");
      return value;
    } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }
  async save(value) {
    await this.prepare();
    const temporary = path.join(this.root, `${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try {
      await secure(temporary, false);
      await handle.writeFile(JSON.stringify({ ...value, base: this.env.base, environment: this.env.name }) + "\n");
      await handle.sync(); await handle.close(); await rename(temporary, this.file);
    } finally { await handle.close(); await rm(temporary, { force: true }); }
  }
  async clear() { await this.prepare(); await rm(this.file, { force: true }); }
}
