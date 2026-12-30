// Shared by the editor and the local store. Text remains text, never active Markdown/HTML.
const controls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u;
const markup=/<\s*(?:!doctype|\/?(?:script|iframe|object|embed|link|style|img|svg|math|form|input|meta|video|audio|source|a)\b)|<[^>\n]{0,512}\bon[a-z]+\s*=|(?:javascript|vbscript|data|file)\s*:\s*(?:\/|[a-z])|!\[[^\]\n]*\]\s*(?:\(|\[)/iu;
const paths=/(?:(?:^|[^a-z])[a-z]:[\\/]|\\\\[^\\]|(?:^|[\s'"“（(=：:])(?:~|\.\.)?[\\/][^\s/]|(?:^|[\s/\\])(?:\.env\b|\.ssh\b|\.aws\b|\.npmrc\b|\.netrc\b|\.gnupg\b|id_(?:rsa|ed25519)\b)|%(?:USERPROFILE|HOME|LOCALAPPDATA|APPDATA|TEMP)%|\$(?:env:)?(?:HOME|USERPROFILE)\b|\/(?:users|home|mnt|opt|tmp|var|etc|root)\/|(?:localhost|127\.0\.0\.1|\[::1\]):\d+\/)/imu;
const privateData=/(?:\b(?:sk-|gh[pousr]_|github_pat_|eyJ|AKIA|AIza|xox[baprs]-)[\w.-]{8,}|(?:authorization|password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key|\btoken|\bcookie|\bsecret|credential|密码|令牌|密钥|口令|凭证|思考过程|内部思考|reasoning|thinking)["' \t]*[:=]\s*\S|(?:bearer|basic)\s+[\w.~+/=-]{8,}|BEGIN [A-Z0-9 ]*PRIVATE KEY|[a-z]{2,12}:\/\/[^\s/@:]+:[^\s/@]+@)/iu;
export function unsafeNote(value){
  if(typeof value!=='string')return true;
  const text=value.normalize('NFKC');
  return controls.test(text)||markup.test(text)||paths.test(text)||privateData.test(text);
}
export const hiddenNote='（已隐藏敏感或不安全内容，请人工核对）';
