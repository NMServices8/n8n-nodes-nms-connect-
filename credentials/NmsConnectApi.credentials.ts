import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';
export class NmsConnectApi implements ICredentialType {
 name = 'nmsConnectApi';
 displayName = 'NMS Connect API';
 icon = { light: 'file:nms-connect.svg', dark: 'file:nms-connect.dark.svg' } as const;
 documentationUrl = 'https://nms-connect-api.berry-owl-2690.chatgpt.site/';
 properties: INodeProperties[] = [{displayName:'API Key',name:'apiKey',type:'string',typeOptions:{password:true},default:'',required:true,description:'Create a sandbox API key in the NMS Connect developer portal'}];
 authenticate: IAuthenticateGeneric = {type:'generic',properties:{headers:{Authorization:'=Bearer {{$credentials.apiKey}}'}}};
 test: ICredentialTestRequest = {request:{baseURL:'https://nms-connect-api.berry-owl-2690.chatgpt.site',url:'/v1/usage',method:'GET'}};
}
