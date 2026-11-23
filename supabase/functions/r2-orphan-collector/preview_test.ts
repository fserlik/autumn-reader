import { assertEquals } from "jsr:@std/assert@1";
import { previewR2Inventory, type PreviewAdapter, type R2Page } from "./preview.ts";
import type { GcDecision, R2ObjectMetadata } from "./policy.ts";

const stageKey=(n:number)=>`staging/04e7c3d5-3b62-47de-bc2e-7cae64a2d1d6/163f1a3f-8362-4c10-999c-f4e44bc1ad${String(n).padStart(2,'0')}`;
const obj=(key:string):R2ObjectMetadata=>({key,size:100,lastModified:"2026-11-14T00:00:00.000Z"});
function adapter(pages:Record<string,Map<string,R2Page>>,options:{failPrefix?:string;failClassification?:boolean}={}):PreviewAdapter {
  return {
    async listPage(prefix,token,pageSize){
      if(options.failPrefix===prefix)throw new Error("injected_list_failure");
      const page=pages[prefix].get(token??"")??{objects:[],nextToken:null};
      if(page.objects.length>pageSize)throw new Error("page_contract_exceeded");
      return page;
    },
    async classifyStaging(objects):Promise<GcDecision[]>{
      if(options.failClassification)throw new Error("injected_db_failure");
      return objects.map(object=>({...object,status:"candidate",reason:"expired_intent_staging_object_after_grace"}));
    },
    async classifyCanonical(objects):Promise<GcDecision[]>{
      return objects.map(object=>({...object,status:"protected",reason:"canonical_deletion_disabled"}));
    },
  };
}

Deno.test("two concurrent dry-runs are read-only and return the same classifications",async()=>{
  const data=adapter({"staging/":new Map([["",{objects:[obj(stageKey(1))],nextToken:null}]]),"books/":new Map()});
  const [a,b]=await Promise.all([
    previewR2Inventory(data,{limit:20,pageSize:2}),
    previewR2Inventory(data,{limit:20,pageSize:2}),
  ]);
  assertEquals(a,b);
  assertEquals([a.dryRun,a.physicalDeletes,a.candidates.staging],[true,0,1]);
});

Deno.test("a partial R2 list error is reported and canonical inventory can still be inspected",async()=>{
  const data=adapter({"staging/":new Map(),"books/":new Map([["",{objects:[obj(`books/${"c".repeat(64)}.epub`)],nextToken:null}]])},{failPrefix:"staging/"});
  const result=await previewR2Inventory(data,{limit:10,pageSize:2});
  assertEquals(result.complete,false);
  assertEquals(result.errors,["staging_r2_list_failed"]);
  assertEquals([result.inspected.canonical,result.protected.canonical,result.physicalDeletes],[1,1,0]);
});

Deno.test("database preview failure protects the entire page",async()=>{
  const data=adapter({"staging/":new Map([["",{objects:[obj(stageKey(2))],nextToken:null}]]),"books/":new Map()},{failClassification:true});
  const result=await previewR2Inventory(data,{limit:10,pageSize:2});
  assertEquals(result.complete,false);
  assertEquals(result.protected.staging,1);
  assertEquals(result.candidates.staging,0);
});

Deno.test("repeated dry-run is idempotent and never exposes a delete operation",async()=>{
  const data=adapter({"staging/":new Map([["",{objects:[obj(stageKey(3))],nextToken:null}]]),"books/":new Map()});
  const a=await previewR2Inventory(data,{limit:10,pageSize:1});
  const b=await previewR2Inventory(data,{limit:10,pageSize:1});
  assertEquals(a,b);
  assertEquals(a.physicalDeletes,0);
});

Deno.test("pagination respects the caller object limit and page size",async()=>{
  const calls:number[]=[];
  const pages:Record<string,Map<string,R2Page>>={
    "staging/":new Map([
      ["",{objects:[obj(stageKey(4)),obj(stageKey(5))],nextToken:"next"}],
      ["next",{objects:[obj(stageKey(6))],nextToken:null}],
    ]),
    "books/":new Map(),
  };
  const base=adapter(pages);
  const wrapped:PreviewAdapter={
    ...base,
    async listPage(prefix,token,pageSize){calls.push(pageSize);return base.listPage(prefix,token,pageSize);},
  };
  const result=await previewR2Inventory(wrapped,{limit:3,pageSize:2});
  assertEquals(result.inspected.total,3);
  assertEquals(result.complete,false); // books/ could not be paginated within the shared object cap.
  assertEquals(calls,[2,1]);
  assertEquals(result.physicalDeletes,0);
});
