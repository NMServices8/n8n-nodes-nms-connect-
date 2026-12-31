import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';
export class NmsConnectApi implements ICredentialType {
 name = 'nmsConnectApi';
 displayName = 'NMS Connect API';
 icon = { light: 'file:nms-connect.svg', dark: 'file:nms-connect.dark.svg' } as const;
 documentationUrl = 'https://nms-connect-staging.nmscorporativo.workers.dev/sandbox';
 properties: INodeProperties[] = [{displayName:'API Key',name:'apiKey',type:'string',typeOptions:{password:true},default:'',required:true,description:'Redeem an invitation in the NMS Connect staging portal to obtain a sandbox API key'}];
 authenticate: IAuthenticateGeneric = {type:'generic',properties:{headers:{Authorization:'=Bearer {{$credentials.apiKey}}'}}};
 test: ICredentialTestRequest = {request:{baseURL:'https://nms-connect-staging.nmscorporativo.workers.dev',url:'/v1/usage',method:'GET'}};
}
