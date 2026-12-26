import { execFile } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { configError } from './errors.js';

// Only a new directory created by this process may be hardened. Never change
// the ACL of a pre-existing directory. Paths are data, never PowerShell code.
const restrict = String.raw`
$ErrorActionPreference = "Stop"
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$path = $env:CINA_ACL_ROOT
function Read-CinaAcl([string] $item) {
  if (((Get-Item -Force -LiteralPath $item).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'link' }
  $acl = Get-Acl -LiteralPath $item
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'owner' }
  return $acl
}
$acl = Read-CinaAcl $path
if ($env:CINA_ACL_MODE -eq 'create') {
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true,$false)
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $path -AclObject $acl
}
$items = @($path)
if ($env:CINA_ACL_MODE -eq 'read') { $items += (Join-Path $path 'profiles.json') }
foreach ($item in $items) {
  $acl = Read-CinaAcl $item
  foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -ne $sid.Value) { throw 'access' }
  }
}
`;
export async function windowsAcl(dir: string, mode: 'create' | 'check' | 'read') {
  if (process.platform !== 'win32') return;
  const root = process.env.SystemRoot;
  if (!root || !isAbsolute(root)) configError('缺少 Windows 系统目录');
  try {
    await promisify(execFile)(
      join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', restrict],
      {
        env: { SystemRoot: root, CINA_ACL_ROOT: dir, CINA_ACL_MODE: mode },
        timeout: 10000,
        windowsHide: true,
      },
    );
  } catch {
    configError('无法验证配置 ACL。请确保当前用户是唯一获准访问配置目录和文件的主体');
  }
}
