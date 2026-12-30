import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, IHttpRequestOptions, INodeExecutionData, INodeProperties, INodeType, INodeTypeDescription } from 'n8n-workflow';
const BASE='https://nms-connect-api.berry-owl-2690.chatgpt.site';
const fields=(...operations: string[])=>({show:{operation:operations}});
const str=(displayName: string,name: string,operations: string[],description: string,required=true): INodeProperties=>({displayName,name,type:'string',default:'',required,displayOptions:fields(...operations),description});
const jsonField=(operations: string[]): INodeProperties=>({displayName:'Payload (JSON)',name:'payload',type:'json',default:'{}',displayOptions:fields(...operations),description:'Synthetic JSON only; the API stores the fingerprint, not the raw payload'});
const uuid=(s: unknown): s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const validId=(s: unknown): string=>{if(!uuid(s))throw Error('A valid NMS UUID is required.');return s;};
function parsePayload(value: unknown): IDataObject[keyof IDataObject] {if(typeof value!=='string')return value as IDataObject[keyof IDataObject];try{return JSON.parse(value)}catch{throw Error('Payload must be valid JSON.');}}
export function requestOptions(operation: string,get: (name: string)=>unknown): IHttpRequestOptions {
 const o: IHttpRequestOptions={method:'GET',url:BASE,headers:{Accept:'application/json'},json:true,timeout:15000,disableFollowRedirect:true,returnFullResponse:false};
 switch(operation){
 case 'create':o.method='POST';o.url+='/v1/events';o.body={source:String(get('source')),type:String(get('eventType')),reference:String(get('reference')),payload:parsePayload(get('payload'))};break;
 case 'list':o.url+='/v1/events';o.qs={after:Number(get('after')),limit:Number(get('limit'))};break;
 case 'get':o.url+='/v1/operations/'+validId(get('operationId'));break;
 case 'history':o.url+='/v1/operations/'+validId(get('operationId'))+'/history';break;
 case 'transition':o.method='POST';o.url+='/v1/operations/'+validId(get('operationId'))+'/transitions';o.body={status:String(get('status')),expected_version:Number(get('expectedVersion')),payload:parsePayload(get('payload'))};if(get('reason'))(o.body as IDataObject).reason=String(get('reason'));if(['failed','cancelled'].includes(String((o.body as IDataObject).status))&&!(o.body as IDataObject).reason)throw Error('Failure/cancellation requires a reason code.');break;
 case 'verify':o.method='POST';o.url+='/v1/events/'+validId(get('eventId'))+'/verify';o.body={payload:parsePayload(get('payload'))};break;
 case 'usage':o.url+='/v1/usage';break;
 default:throw Error('Unsupported NMS operation');
 }
 if(['create','transition'].includes(operation)){const k=get('idempotencyKey');if(typeof k!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(k))throw Error('Provide a stable idempotency key (1–128 ASCII characters).');o.headers!['Idempotency-Key']=k;}
 return o;
}
export class NmsConnect implements INodeType {
 description: INodeTypeDescription={displayName:'NMS Connect',name:'nmsConnect',icon:{light:'file:nms-connect.svg',dark:'file:nms-connect.dark.svg'},group:['transform'],version:1,usableAsTool:true,subtitle:'={{$parameter.operation}}',description:'Record, trace and verify synthetic digital operations in the NMS Connect pilot',defaults:{name:'NMS Connect'},inputs:[NodeConnectionTypes.Main],outputs:[NodeConnectionTypes.Main],credentials:[{name:'nmsConnectApi',required:true}],properties:[
 {displayName:'Resource',name:'resource',type:'options',noDataExpression:true,default:'event',options:[{name:'Event',value:'event'},{name:'Operation',value:'operation'},{name:'Usage',value:'usage'}]},
 {displayName:'Operation',name:'operation',type:'options',default:'create',noDataExpression:true,displayOptions:{show:{resource:['event']}},options:[{name:'Create',value:'create',action:'Create an event'},{name:'List',value:'list',action:'List events'},{name:'Verify Payload',value:'verify',action:'Verify an event payload'}]},
 {displayName:'Operation',name:'operation',type:'options',default:'get',noDataExpression:true,displayOptions:{show:{resource:['operation']}},options:[{name:'Get',value:'get',action:'Get an operation'},{name:'Get History',value:'history',action:'Get operation history'},{name:'Transition',value:'transition',action:'Transition an operation'}]},
 {displayName:'Operation',name:'operation',type:'options',default:'usage',noDataExpression:true,displayOptions:{show:{resource:['usage']}},options:[{name:'Get',value:'usage',action:'Get daily usage'}]},
 str('Source','source',['create'],'Identifier of sending application, e.g. demo.logistics'),
 str('Event Type','eventType',['create'],'Event identifier, e.g. delivery.created'),
 str('Reference','reference',['create'],'Synthetic external operation reference, no personal data'),
 str('Idempotency Key','idempotencyKey',['create','transition'],'Stable unique identifier for this logical request; reuse on retries'),
 str('Operation ID','operationId',['get','history','transition'],'NMS operation UUID'),
 str('Event ID','eventId',['verify'],'NMS event UUID'),
 {displayName:'Status',name:'status',type:'options',default:'processing',required:true,displayOptions:fields('transition'),options:[{name:'Cancelled',value:'cancelled'},{name:'Confirmed',value:'confirmed'},{name:'Failed',value:'failed'},{name:'Processing',value:'processing'}]},
 {displayName:'Expected Version',name:'expectedVersion',type:'number',default:1,typeOptions:{minValue:1,numberPrecision:0},required:true,displayOptions:fields('transition'),description:'Current version of operation'},
 str('Reason Code','reason',['transition'],'Required for failed or cancelled status; short ASCII reason code',false),
 jsonField(['create','transition','verify']),
 {displayName:'After Cursor',name:'after',type:'number',default:0,required:true,typeOptions:{minValue:0,numberPrecision:0},displayOptions:fields('list'),description:'Use next_cursor from the previous page'},
 {displayName:'Page Limit',name:'limit',type:'number',default:50,description:'Max number of results to return',typeOptions:{minValue:1,maxValue:100,numberPrecision:0},displayOptions:fields('list')}
 ]};
 async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {const items=this.getInputData(),result: INodeExecutionData[]=[];for(let i=0;i<items.length;i++){try{const op=String(this.getNodeParameter('operation',i)),get=(n: string)=>this.getNodeParameter(n,i);const opts=requestOptions(op,get);const output=await this.helpers.httpRequestWithAuthentication.call(this,'nmsConnectApi',opts);result.push({json:output as IDataObject,pairedItem:{item:i}})}catch(e){const message=typeof e?.message==='string'&&/^([A-Za-z ]+ (must be|required|requires)|Provide a stable|Unsupported NMS|A valid NMS)/.test(e.message)?e.message:'NMS request failed. Check credentials, scope, quota, request details, and service status; retry writes with the original idempotency key.';if(this.continueOnFail()){result.push({json:{error:message},pairedItem:{item:i}});continue;}throw new NodeOperationError(this.getNode(),message,{itemIndex:i})}}return [result];}
}

