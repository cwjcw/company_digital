import { mkdtemp, mkdir, writeFile, chmod, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { AiCallError, loadAiModel } from './ai-model.client';

describe('AI model secret integration boundary',()=>{
  let root:string;
  const registry=(modelId='deepseek-flash',baseUrl='https://api.deepseek.com')=>({schema_version:1,providers:{deepseek:{provider_id:'deepseek',api_base_url:baseUrl,models:[{registry_id:'kdos-abnormal-judge',model_id:modelId,display_name:'合成模型',api_key_refs:['deepseek/kdos-abnormal-cost'],projects:['kdos-abnormal-cost'],enabled:true}],api_keys:[{id:'deepseek/kdos-abnormal-cost',file:path.join(root,'secrets/deepseek/kdos-abnormal-cost.env'),env_var:'DEEPSEEK_API_KEY',projects:['kdos-abnormal-cost'],enabled:true}]}}});
  beforeEach(async()=>{root=await mkdtemp(path.join(os.tmpdir(),'kdos-ai-test-'));await mkdir(path.join(root,'secrets/deepseek'),{recursive:true,mode:0o700});await writeFile(path.join(root,'providers.yaml'),stringify(registry()),{mode:0o600});});
  afterEach(async()=>{await rm(root,{recursive:true,force:true});});
  it('loads an explicit reference without silently selecting another model or provider',async()=>{
    const synthetic='synthetic-test-secret-not-a-real-api-key';await writeFile(path.join(root,'secrets/deepseek/kdos-abnormal-cost.env'),`DEEPSEEK_API_KEY=${synthetic}\n`,{mode:0o600});
    expect((await loadAiModel(root,'kdos-abnormal-judge')).model.modelId).toBe('deepseek-flash');
    await writeFile(path.join(root,'providers.yaml'),stringify(registry('another-model')));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_MODEL_UNAVAILABLE'});
    await writeFile(path.join(root,'providers.yaml'),stringify(registry('deepseek-flash','https://attacker.invalid')));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
  });
  it('distinguishes missing keys, malformed configuration and unsafe permissions without returning secret content',async()=>{
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_KEY_NOT_CONFIGURED'});
    await chmod(path.join(root,'providers.yaml'),0o644);
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_KEY_PERMISSIONS'});
    await chmod(path.join(root,'providers.yaml'),0o600);await writeFile(path.join(root,'providers.yaml'),'[malformed yaml');
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toBeInstanceOf(AiCallError);
  });
  it('rejects symbolic-link secret references',async()=>{
    const target=path.join(root,'synthetic.env');await writeFile(target,'DEEPSEEK_API_KEY=synthetic-secret-not-real',{mode:0o600});
    await symlink(target,path.join(root,'secrets/deepseek/kdos-abnormal-cost.env'));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_KEY_NOT_CONFIGURED'});
  });
  it('accepts provisioning metadata only when it agrees with the registered model and origin',async()=>{
    const filename=path.join(root,'secrets/deepseek/kdos-abnormal-cost.env');
    const synthetic='DEEPSEEK_API_KEY=synthetic-test-secret-not-real\n';
    await writeFile(filename,`${synthetic}DEEPSEEK_BASE_URL=https://api.deepseek.com\nDEEPSEEK_MODEL=deepseek-flash\n`,{mode:0o600});
    expect((await loadAiModel(root,'kdos-abnormal-judge')).model.modelId).toBe('deepseek-flash');
    await writeFile(filename,`${synthetic}DEEPSEEK_BASE_URL=https://attacker.invalid\n`);
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    await writeFile(filename,`${synthetic}DEEPSEEK_MODEL=another-model\n`);
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    await writeFile(filename,`${synthetic}${synthetic}`);
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_KEY_NOT_CONFIGURED'});
  });
  it('honors model/key enablement and project scope, rejects duplicate aliases and redirects',async()=>{
    const filename=path.join(root,'providers.yaml');
    const disabled=registry();disabled.providers.deepseek.models[0].enabled=false;await writeFile(filename,stringify(disabled));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    const wrongScope=registry();wrongScope.providers.deepseek.api_keys[0].projects=['another-project'];await writeFile(filename,stringify(wrongScope));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    const duplicate=registry();duplicate.providers.deepseek.models.push({...duplicate.providers.deepseek.models[0]});await writeFile(filename,stringify(duplicate));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    const outside=registry();outside.providers.deepseek.api_keys[0].file='/outside/synthetic.env';await writeFile(filename,stringify(outside));
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
    await writeFile(filename,'schema_version: 1\nschema_version: 2\n');
    await expect(loadAiModel(root,'kdos-abnormal-judge')).rejects.toMatchObject({code:'AI_CONFIG_INVALID'});
  });
});
