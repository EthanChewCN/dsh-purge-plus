/* [dsh-purge-plus] Safe 3.0 角色工具裁剪表（按预设 config.profile 生效）。 */
export const PROFILE_EXCLUDES = {
  recon: new Set([
    'redteam_asset_assess', 'redteam_vuln_add', 'redteam_vuln_update',
    'redteam_credential_add', 'redteam_access_add', 'redteam_webshell_add', 'redteam_webshell_update',
    'redteam_tunnel_add', 'redteam_tunnel_update', 'redteam_score_hit', 'redteam_score_point_save',
    'redteam_score_report', 'redteam_report', 'redteam_report_targets', 'redteam_role_prompt_reset',
    'redteam_poc_add', 'redteam_poc_update', 'redteam_poc_use', 'redteam_attack_file_add',
    'redteam_shot_delete', 'redteam_http_evidence_add',
    'redteam_host', 'redteam_next_action',
    'redteam_asset', 'redteam_asset_next',
  ]),
  assess: new Set([
    'redteam_vuln_add', 'redteam_vuln_update', 'redteam_credential_add', 'redteam_access_add',
    'redteam_webshell_add', 'redteam_webshell_update', 'redteam_tunnel_add', 'redteam_tunnel_update',
    'redteam_score_hit', 'redteam_score_point_save', 'redteam_score_report', 'redteam_report',
    'redteam_report_targets', 'redteam_role_prompt_reset', 'redteam_poc_add', 'redteam_poc_update',
    'redteam_poc_use', 'redteam_attack_file_add', 'redteam_shot_delete',
    'redteam_host', 'redteam_next_action',
    'redteam_asset', 'redteam_asset_next',
  ]),
  'vuln-scan': new Set([
    'redteam_asset_assess', 'redteam_access_add', 'redteam_webshell_add', 'redteam_webshell_update',
    'redteam_tunnel_add', 'redteam_tunnel_update', 'redteam_session_check', 'redteam_score_point_save',
    'redteam_report', 'redteam_report_targets', 'redteam_role_prompt_reset', 'redteam_shot_delete',
    'redteam_host', 'redteam_next_action',
  ]),
  exploit: new Set([
    'redteam_asset_assess', 'redteam_score_point_save', 'redteam_report', 'redteam_report_targets',
    'redteam_role_prompt_reset', 'redteam_shot_delete',
    'redteam_host', 'redteam_next_action',
  ]),
  'internal-recon': new Set([
    'redteam_vuln_add', 'redteam_vuln_update', 'redteam_credential_add', 'redteam_access_add',
    'redteam_webshell_add', 'redteam_webshell_update', 'redteam_tunnel_add', 'redteam_tunnel_update',
    'redteam_score_hit', 'redteam_score_point_save', 'redteam_score_report', 'redteam_report',
    'redteam_report_targets', 'redteam_role_prompt_reset', 'redteam_poc_add', 'redteam_poc_update',
    'redteam_poc_use', 'redteam_attack_file_add', 'redteam_shot_delete', 'redteam_http_evidence_add',
    'redteam_data_proof',
    'redteam_asset', 'redteam_asset_next',
  ]),
  internal: new Set([
    'redteam_score_point_save', 'redteam_report', 'redteam_report_targets', 'redteam_role_prompt_reset',
    'redteam_shot_delete',
    'redteam_asset', 'redteam_asset_next',
  ]),
};
