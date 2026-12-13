import { unpackNativeAnimation } from './native-animation-pack.js';
import * as THREE from './vendor/three.module.js';
import { parsePos } from './native-combat.js';
import { createHairSprings, validateHairRig } from './hair-springs.js';
import {createProportionalRig,validateProportionalRig} from './proportional-rig.js';
import {configureSourceMaterial} from './character-materials.js?v=20261213-doubao-detail';
import {createSkirtRig,validateSkirtRig} from './skirt-rig.js?v=20261213-doubao-clearance';
import {createSkirtCollision,validateSkirtCollision} from './skirt-collision.js?v=20261206-short-hem-limit';

// Original SKC skin + BNC rest skeleton + BANIM frame data. No procedural body.
// All input assets are read-only copies extracted by scripts/extract-character-assets.py.
const baseURL=new URL('./assets/original/characters/',import.meta.url);
const dataCache=new Map(), textureCache=new Map(), enhancedCache=new Map();
// Parent labels are immutable BANIM metadata, shared by actors using the same
// animation. Bound the cache so traversing every pose cannot retain all frames.
const parentFrameCache=new WeakMap();
function frameParents(animation,frame){
  let cache=parentFrameCache.get(animation);
  if(!cache){cache=new Map();parentFrameCache.set(animation,cache);}
  if(cache.has(frame))return cache.get(frame);
  const start=animation.frameOffset(frame)+20+animation.boneCount*16;
  const parents=Array.from({length:animation.dummyCount},(_,i)=>animation.decoder.decode(animation.bytes.subarray(start+i*33,start+i*33+5)).replace(/\0+$/,''));
  const result={parents,signature:parents.join('|')};cache.set(frame,result);
  if(cache.size>128)cache.delete(cache.keys().next().value);
  return result;
}
// Sticky fallback for NULL parent labels (see setPoseFrame): the dominant
// non-NULL parent per dummy, sampled sparsely so a cold evaluation of the one
// NULL range still binds the weapon dummies to their hand chain.
const dummyParentDefaults=new WeakMap();
function parentDefaults(animation){
  const cached=dummyParentDefaults.get(animation);if(cached)return cached;
  const parents=new Array(animation.dummyCount).fill(null);let idle=0;
  for(let frame=0;frame<animation.frameCount&&idle<64;frame+=16){
    const start=animation.frameOffset(frame)+20+animation.boneCount*16;let filled=0;
    for(let i=0;i<animation.dummyCount;i++){
      if(parents[i])continue;
      const name=animation.decoder.decode(animation.bytes.subarray(start+i*33,start+i*33+5)).replace(/\0+$/,'');
      if(name&&name!=='NULL'){parents[i]=name;filled++;}
    }
    idle=filled?0:idle+1;
  }
  dummyParentDefaults.set(animation,parents);return parents;
}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
import { DEFAULT_CHARACTER_APPEARANCE, NATIVE_APPEARANCES, NATIVE_CHARACTERS, resolveCharacterAppearance } from './character-catalog.js';
export { DEFAULT_CHARACTER_APPEARANCE, NATIVE_APPEARANCES, NATIVE_CHARACTERS };
export const NATIVE_POSES=Object.freeze({idle:0,swordReady:6,spearReady:7,bladeReady:8,guard:16,spearGuard:17,bladeGuard:18,walk:140,run:144,jump:151,fall:152,hit:90,death:117,attack:262,attack2:263,attack3:264,spearAttack:279,bladeAttack:295});


export function parseNativeSkin(text){
  const materials=[...text.matchAll(/^\s*Material\s*\r?\n([\s\S]*?)(?=^\s*Material\s*$|^\s*Vertices:)/gm)].map(m=>({texture:m[1].match(/Texture\s+(\S+)/)?.[1].toLowerCase(),twoSide:/TwoSide\s+TRUE/i.test(m[1]),alpha:/Option\s+ALPHA/i.test(m[1]),opacity:Number(m[1].match(/Opacity\s+(\S+)/)?.[1]??1)}));
  const positions=[],uvs=[],skinIndices=[],skinWeights=[],faces=[];
  for(const m of text.matchAll(/^\s*v\s+([^\r\n]+)/gm)){
    const t=m[1].trim().split(/\s+/),uv=t.indexOf('vt'),bp=t.indexOf('Bones'),count=Number(t[bp+1]);
    positions.push(...t.slice(0,3).map(Number));uvs.push(Number(t[uv+1]),Number(t[uv+2]));
    const influences=Array.from({length:count},(_,i)=>[Number(t[bp+2+i*2]),Number(t[bp+3+i*2])]).sort((a,b)=>b[1]-a[1]).slice(0,4);
    const sum=influences.reduce((n,v)=>n+v[1],0)||1;
    for(let i=0;i<4;i++){skinIndices.push(influences[i]?.[0]??0);skinWeights.push((influences[i]?.[1]??0)/sum);}
  }
  for(const m of text.matchAll(/^\s*f\s+([^\r\n]+)/gm)){
    const t=m[1].trim().split(/\s+/).map(Number);if(t[0]!==3)throw new Error('Native skin uses unsupported non-triangle face');faces.push({material:t[1],indices:t.slice(2,5)});
  }
  const nv=Number(text.match(/Vertices:\s*(\d+)/)?.[1]),nf=Number(text.match(/Triangles:\s*(\d+)/)?.[1]);
  if(positions.length!==nv*3||faces.length!==nf||!materials.length||positions.some(v=>!Number.isFinite(v))||faces.some(f=>f.material<0||f.material>=materials.length||f.indices.some(v=>v<0||v>=nv)))throw new Error('Invalid native SKC geometry');
  return {materials,positions,uvs,skinIndices,skinWeights,faces,vertexCount:nv,triangleCount:nf};
}

export function parseNativeBones(text){
  const entries=[...text.matchAll(/\b(bone|Dummey)\s+(\S+)\s*\{([^}]+)\}/g)].map(m=>{
    const get=name=>m[3].match(new RegExp(name+'\\s+([^\\r\\n]+)'))?.[1].trim();
    return {kind:m[1]==='bone'?'bone':'dummy',name:m[2],parent:get('parent'),position:get('pivot').split(/\s+/).map(Number),quaternion:get('quaternion').split(/\s+/).map(Number)};
  });
  const bones=entries.filter(e=>e.kind==='bone'),dummies=entries.filter(e=>e.kind==='dummy');
  if(bones.length!==Number(text.match(/Bones:\s*(\d+)/)?.[1])||dummies.length!==Number(text.match(/Dummey:\s*(\d+)/)?.[1]))throw new Error('Invalid BNC skeleton count');
  return {entries,bones,dummies};
}

export function parseNativeAnimation(buffer){
  const bytes=new Uint8Array(buffer),v=new DataView(buffer),decoder=new TextDecoder();
  if(decoder.decode(bytes.subarray(0,5))!=='BANIM')throw new Error('Unsupported native animation');
  const boneCount=v.getInt32(5,true),dummyCount=v.getInt32(9,true),frameCount=v.getInt32(13,true),fps=v.getInt32(17,true),stride=20+boneCount*16+dummyCount*33;
  if(boneCount<=0||boneCount>512||dummyCount<0||dummyCount>512||frameCount<=0||fps<=0||21+stride*frameCount!==bytes.length)throw new Error('Invalid BANIM dimensions');
  const frameOffset=frame=>21+clamp(Math.floor(frame),0,frameCount-1)*stride;
  for(let frame=0;frame<frameCount;frame++){const o=frameOffset(frame);if(v.getInt32(o,true)!==-1||v.getInt32(o+4,true)!==frame)throw new Error('Invalid BANIM frame sequence');}
  return {buffer,view:v,bytes,decoder,boneCount,dummyCount,frameCount,fps,stride,frameOffset};
}

export function parseNativePoses(text){
  const poses={};
  for(const m of text.matchAll(/^Pose\s+(\d+)[^\r\n]*\r?\n\s*\{/gm)){
    let depth=1,end=m.index+m[0].length;
    for(;end<text.length&&depth;end++){if(text[end]==='{')depth++;else if(text[end]==='}')depth--;}
    const block=text.slice(m.index+m[0].length,end-1),get=key=>block.match(new RegExp('^\\s*'+key+'\\s+(-?[\\d.]+)','im'))?.[1];
    const start=get('Start'),finish=get('End');if(start===undefined||finish===undefined)continue;
    poses[Number(m[1])]={id:Number(m[1]),source:Number(get('source')??0),start:Number(start),end:Number(finish),loopStart:get('LoopStart')===undefined?null:Number(get('LoopStart')),loopEnd:get('LoopEnd')===undefined?null:Number(get('LoopEnd')),link:get('link')===undefined?null:Number(get('link'))};
  }
  return poses;
}

async function resource(url,type='text'){
  const response=await fetch(url);if(!response.ok)throw new Error(`Native character asset ${response.status}: ${url}`);return type==='buffer'?response.arrayBuffer():response.text();
}
function cachedData(id){
  const key=String(id).replace(/^p/,'');
  if(!/^\d+$/.test(key))throw new Error('Invalid character id');
  if(!dataCache.has(key))dataCache.set(key,(async()=>{
    const path=new URL(`p${key}/`,baseURL);
    const [skin,bnc,personal,common,pos]=await Promise.all([resource(new URL(`p${key}.skc`,path)),resource(new URL(`p${key}.bnc`,path)),resource(new URL(`p${key}.amb`,path),'buffer'),getCommon(),resource(new URL(`p${key}.pos`,path))]);
    return {id:Number(key),path,skin:parseNativeSkin(skin),skeleton:parseNativeBones(bnc),animations:[common,parseNativeAnimation(personal)],poses:parseNativePoses(pos),combatPoses:parsePos(pos,{file:`pmodel/P${key}.POS`})};
  })().catch(error=>{dataCache.delete(key);throw error;}));
  return dataCache.get(key);
}
let commonPromise;
async function loadCommonAnimation() {
  if (typeof DecompressionStream === 'function') {
    try {
      const response = await fetch(new URL('common/character.v1.ambpack.gz', baseURL));
      if (response.ok && response.body) {
        const expanded = response.body.pipeThrough(new DecompressionStream('gzip'));
        return parseNativeAnimation(unpackNativeAnimation(await new Response(expanded).arrayBuffer()));
      }
    } catch (error) {
      console.warn('压缩动作包读取失败，使用原版动作文件', error);
    }
  }
  return parseNativeAnimation(await resource(new URL('common/character.amb', baseURL), 'buffer'));
}
function getCommon() {
  return commonPromise ||= loadCommonAnimation().catch(error => { commonPromise = null; throw error; });
}
function nativeTexture(url,color=true){
  // Textures are shared between actors and appearance variants. Only the
  // actor-owned geometry/materials are disposed; these cached maps stay alive.
  const key=`${color?'color':'data'}:${url}`;if(!textureCache.has(key))textureCache.set(key,new Promise((resolve,reject)=>new THREE.TextureLoader().load(String(url),t=>{t.colorSpace=color?THREE.SRGBColorSpace:THREE.NoColorSpace;t.anisotropy=4;resolve(t);},undefined,reject)).catch(error=>{textureCache.delete(key);throw error;}));
  return textureCache.get(key);
}
function webTextureName(name){return name.replace(/\.(tga|bmp)$/i,'.png');}
function applyQuaternion(target,wxyz){target.set(wxyz[1],wxyz[2],wxyz[3],wxyz[0]).normalize();}

// The Blender export uses the same native Z-up coordinates, bone indices and
// UV convention as SKC. Never replace BNC, AMB, POS or the attachment hierarchy.
export function validateEnhancedSkin(skin,boneCount=30){
  validateProportionalRig(skin?.bodyRig,boneCount);
  const totalBones=boneCount+validateHairRig(skin?.secondaryMotion,boneCount)+validateSkirtRig(skin?.skirtRig,boneCount);
  const finite=values=>Array.isArray(values)&&values.every(Number.isFinite),nv=skin?.positions?.length/3;
  if(!Number.isInteger(nv)||nv<3||!finite(skin.positions)||!finite(skin.uvs)||skin.uvs.length!==nv*2||!finite(skin.skinIndices)||skin.skinIndices.length!==nv*4||!finite(skin.skinWeights)||skin.skinWeights.length!==nv*4||!Array.isArray(skin.materials)||!skin.materials.length||!Array.isArray(skin.faces)||!skin.faces.length)throw new Error('Invalid enhanced character geometry');
  if(skin.skinIndices.some(i=>!Number.isInteger(i)||i<0||i>=totalBones)||skin.skinWeights.some(w=>w<0))throw new Error('Enhanced character uses an incompatible skeleton');
  for(let i=0;i<nv;i++){const sum=skin.skinWeights.slice(i*4,i*4+4).reduce((a,b)=>a+b,0);if(Math.abs(sum-1)>.01)throw new Error('Invalid enhanced character skin weights');}
  if(skin.faces.some(f=>!Number.isInteger(f.material)||f.material<0||f.material>=skin.materials.length||!Array.isArray(f.indices)||f.indices.length!==3||f.indices.some(i=>!Number.isInteger(i)||i<0||i>=nv)))throw new Error('Invalid enhanced character faces');
  if(skin.normals!==undefined&&(!finite(skin.normals)||skin.normals.length!==nv*3))throw new Error('Invalid enhanced character normals');
  if(skin.colors!==undefined&&(!Array.isArray(skin.colors)||skin.colors.length!==nv*3||skin.colors.some(v=>!Number.isInteger(v)||v<0||v>255)))throw new Error('Invalid enhanced character vertex colors');
  if(skin.colors===undefined&&skin.materials.some(material=>material.vertexColors===true))throw new Error('Missing enhanced character vertex colors');
  validateSkirtCollision(skin.skirtCollision,nv,boneCount,skin.materials.length);
  return {...skin,vertexCount:nv,triangleCount:skin.faces.length};
}
export async function loadEnhancedCharacterData(id=0,appearance=DEFAULT_CHARACTER_APPEARANCE){
  appearance=resolveCharacterAppearance(appearance);
  const descriptor=NATIVE_APPEARANCES[appearance];
  if(!descriptor?.assetPath)throw new Error('Unknown enhanced character appearance');
  if(Number(id)!==descriptor.characterId)throw new Error(`${descriptor.label}目前仅提供孟星魂骨架适配`);
  const key=`${Number(id)}:${appearance}`,enhancedURL=new URL(descriptor.assetPath,import.meta.url);
  if(!enhancedCache.has(key))enhancedCache.set(key,(async()=>{
    const manifestURL=new URL('manifest.json',enhancedURL);
    if(descriptor.assetRevision)manifestURL.searchParams.set('v',descriptor.assetRevision);
    const manifestResponse=await fetch(manifestURL);if(!manifestResponse.ok)throw new Error(`人物资源尚未就绪（${manifestResponse.status}）`);
    const manifest=await manifestResponse.json();if(manifest.characterId!==descriptor.characterId||typeof manifest.mesh!=='string'||(manifest.appearance!==undefined&&manifest.appearance!==appearance))throw new Error('人物外观资源清单与骨架或外观不匹配');
    const meshURL=new URL(manifest.mesh,enhancedURL);
    if(descriptor.assetRevision)meshURL.searchParams.set('v',descriptor.assetRevision);
    const meshResponse=await fetch(meshURL);if(!meshResponse.ok)throw new Error(`人物模型读取失败（${meshResponse.status}）`);
    return {manifest,skin:validateEnhancedSkin(await meshResponse.json()),path:new URL('./',meshURL)};
  })().catch(error=>{enhancedCache.delete(key);throw error;}));
  return enhancedCache.get(key);
}

function appearanceCompleteness(manifest){
  const complete=manifest?.complete!==false&&manifest?.completeness?.faceGeometry!==false;
  const reason=complete?null:(manifest?.incompleteReason|| (manifest?.completeness?.faceGeometry===false?'人物模型缺少脸部网格，当前只能查看不完整预览':'人物模型资源尚不完整，当前只能查看不完整预览'));
  return {complete,completeness:manifest?.completeness??null,reason};
}

function createSkinVisual(skin,path,{enhanced=false,loadTextures=true}={}){
  const materials=skin.materials.map(s=>{
    const opacity=Number.isFinite(s.opacity)?clamp(s.opacity,0,1):1;
    // PMX hair/eyelash cards use cutout textures. Keep those depth-writing and
    // opaque; alpha blending would sort overlapping eyes, hair and face badly.
    const alphaTest=Number.isFinite(s.alphaTest)?clamp(s.alphaTest,0,1):(s.alpha ? .35 : 0);
    const transparent=typeof s.transparent==='boolean'?s.transparent:opacity<.99;
    const depthWrite=s.depthWrite??true;
    const Material=enhanced&&(s.hairSurface||s.skinSurface||s.fabricSheen>0)?THREE.MeshPhysicalMaterial:THREE.MeshStandardMaterial;
    // On an antialiased canvas, partial pixel coverage smooths the edge of
    // a cutout as it moves while keeping its opaque depth/sorting behavior.
    const alphaToCoverage=enhanced&&alphaTest>0&&!transparent&&depthWrite;
    const material=new Material({name:s.name??'',color:enhanced?(s.color??0xffffff):0xffffff,roughness:enhanced?(s.roughness??.78):.85,metalness:enhanced?(s.metalness??0):0,side:s.twoSide?THREE.DoubleSide:THREE.FrontSide,transparent,opacity,alphaTest,depthWrite,alphaToCoverage});
    material.vertexColors=enhanced&&s.vertexColors===true;
    if(enhanced)configureSourceMaterial(material,s);
    return material;
  });
  if(enhanced)materials.forEach((material,i)=>{const strength=skin.materials[i].normalScale;if(Number.isFinite(strength))material.normalScale.setScalar(strength);else if(Array.isArray(strength)&&strength.length===2&&strength.every(Number.isFinite))material.normalScale.fromArray(strength);});
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(skin.positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(skin.uvs,2));geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skin.skinIndices,4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skin.skinWeights,4));
  if(enhanced&&skin.colors)geometry.setAttribute('color',new THREE.Uint8BufferAttribute(skin.colors,3,true));
  const indices=[];for(let i=0;i<materials.length;i++){const start=indices.length;for(const f of skin.faces)if(f.material===i)indices.push(...f.indices);if(indices.length>start)geometry.addGroup(start,indices.length-start,i);}
  geometry.setIndex(indices);if(skin.normals)geometry.setAttribute('normal',new THREE.Float32BufferAttribute(skin.normals,3));else geometry.computeVertexNormals();geometry.computeBoundingSphere();
  const mesh=new THREE.SkinnedMesh(geometry,materials);mesh.castShadow=true;mesh.receiveShadow=true;mesh.frustumCulled=false;
  const dispose=()=>{geometry.dispose();materials.forEach(m=>m.dispose());mesh.removeFromParent();};
  const ready=loadTextures?Promise.all(materials.map(async(material,i)=>{
    const s=skin.materials[i],textureName=s.texture;
    if(textureName&&textureName!=='null'){material.map=await nativeTexture(new URL(enhanced?textureName:`textures/${webTextureName(textureName)}`,path));if(enhanced&&Number.isFinite(s.textureAnisotropy))material.map.anisotropy=clamp(s.textureAnisotropy,1,16);material.needsUpdate=true;}
    if(enhanced)for(const [key,name] of [['normalMap',s.normal],['roughnessMap',s.roughnessMap],['metalnessMap',s.metalnessMap]])if(name){material[key]=await nativeTexture(new URL(name,path),false);material.needsUpdate=true;}
    if(enhanced&&s.emissiveMap){
      material.emissiveMap=await nativeTexture(new URL(s.emissiveMap,path));
      material.emissive.setHex(s.emissive??0xffffff);
      material.emissiveIntensity=Number.isFinite(s.emissiveIntensity)?Math.max(0,s.emissiveIntensity):1;
      material.needsUpdate=true;
    }
  })):Promise.resolve();
  return {mesh,ready,secondaryMotion:null,proportionalRig:null,skirtRig:null,skirtCollision:null,dispose(){this.skirtCollision?.dispose();this.skirtRig?.dispose();this.secondaryMotion?.dispose();this.proportionalRig?.dispose();dispose();}};
}

// Sparse bind-space poses owned by this visual, never by the shared asset.
function createGripPose(mesh,rig,spec){
  const {bone,anchor,handle,blade}=spec;
  const valid=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
  const invalid=()=>{throw new Error('Invalid visual grip pose');};
  if(!rig||!Number.isInteger(bone)||!rig.bones[bone]||!valid(anchor,3)||!valid(handle,3))invalid();
  if(blade&&(!valid(blade.right?.anchor,3)||!valid(blade.left?.anchor,3)||!valid(blade.left?.basis,9)
    ||!Number.isInteger(blade.left.bone)||!rig.bones[blade.left.bone]?.parent?.parent||!rig.bones[bone].parent?.parent))invalid();
  function fingers(indices,poses){
    if(!Array.isArray(indices)||!indices.every(i=>Number.isInteger(i)&&i>=0&&i<mesh.geometry.attributes.position.count))invalid();
    const changes=['position','normal'].map(name=>{
      const attr=mesh.geometry.attributes[name],open=indices.flatMap(j=>[attr.getX(j),attr.getY(j),attr.getZ(j)]);
      const values=poses.map(p=>p[name+'s']);
      if(!values.every(v=>valid(v,open.length)))invalid();
      return {attr,open,values};
    });
    let mode=-1,amount=0;
    return (next,t=1)=>{
      if(next===mode&&amount===t)return;
      mode=next;amount=t;
      for(const {attr,open,values} of changes){
        const to=values[mode]||open;
        for(let i=0;i<indices.length;i++){
          const k=3*i;
          attr.setXYZ(indices[i],open[k]+(to[k]-open[k])*t,open[k+1]+(to[k+1]-open[k+1])*t,open[k+2]+(to[k+2]-open[k+2])*t);
        }
        attr.needsUpdate=true;
      }
    };
  }
  const closeRight=fingers(spec.indices,blade?[spec,blade.right]:[spec]);
  const closeLeft=blade&&fingers(blade.left.indices,[blade.left]);
  const palm=new THREE.Vector3().fromArray(anchor).applyMatrix4(rig.skeleton.boneInverses[bone]);
  const axisPoint=new THREE.Vector3().fromArray(handle),delta=new THREE.Vector3(),current=new THREE.Vector3();
  const bladePalm=blade&&new THREE.Vector3().fromArray(blade.right.anchor).applyMatrix4(rig.skeleton.boneInverses[bone]);
  const support=blade&&createBladeSupport(rig,blade.left,rig.bones[bone]);
  const primary=new THREE.Vector3(),secondary=new THREE.Vector3();
  let paired=false;
  return {
    bone,
    equip(held,weapon,modelId){
      paired=!!blade&&held&&weapon==='blade';
      if(paired){
        if(modelId==='collection-butterfly-blade'){
          primary.set(-.02,-1.36,-.015);secondary.set(-.02,1.35,-.015);
        }else{
          primary.set(.17,1.42,-.03);secondary.set(.42,4.13,-.03);
        }
      }
      closeRight(!held?-1:paired?1:0);
      if(!paired)closeLeft?.(-1);
    },
    align(target,pivot,host){
      // Keep the authored slide for one-handed clips. With both hands on a
      // blade anchor to the displayed handle, even when its dummy slides.
      const reference=paired&&host!==pivot?target:pivot.matrixWorld;
      delta.copy(paired?bladePalm:palm).applyMatrix4(rig.bones[bone].matrixWorld)
        .sub(current.copy(paired?primary:axisPoint).applyMatrix4(reference));
      target.setPosition(current.setFromMatrixPosition(target).add(delta));
    },
    support(matrix,pivot,nativeBones){
      if(!paired)return;
      closeLeft(0,support(matrix,secondary,pivot,nativeBones));
      rig.skeleton.update();
    }
  };
}

// Two-link IK in the prop frame. The original skeleton still drives combat,
// release timing and the blade orientation; only display rotations change.
function createBladeSupport(rig,spec,otherHand){
  const {bones,skeleton}=rig,hand=bones[spec.bone],fore=hand.parent,upper=fore.parent;
  const bind=skeleton.boneInverses[spec.bone].clone().invert();
  const basis=new THREE.Matrix3().set(...spec.basis);
  const rotation=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().setFromMatrix3(basis));
  const handBind=new THREE.Quaternion().setFromRotationMatrix(bind);
  const wristOffset=new THREE.Vector3().setFromMatrixPosition(bind).sub(new THREE.Vector3().fromArray(spec.anchor)).applyQuaternion(rotation);
  const l1=fore.position.length(),l2=hand.position.length();
  const inverse=new THREE.Matrix4(),toWorld=new THREE.Quaternion(),handQ=new THREE.Quaternion();
  const shoulder=new THREE.Vector3(),wrist=new THREE.Vector3(),elbow=new THREE.Vector3(),reach=new THREE.Vector3();
  const tmp=new THREE.Vector3(),axis=new THREE.Vector3(),turn=new THREE.Quaternion(),parentQ=new THREE.Quaternion();
  const outward=new THREE.Vector3(),pole=new THREE.Vector3();
  const foreBind=new THREE.Quaternion().setFromRotationMatrix(skeleton.boneInverses[bones.indexOf(fore)].clone().invert());
  const frame=new THREE.Matrix4(),desired=new THREE.Quaternion();
  const otherArm=new THREE.Line3(),away=new THREE.Vector3(),sample=new THREE.Vector3();
  const gripPoint=new THREE.Vector3();
  function clearance(t){
    sample.lerpVectors(elbow,wrist,t);
    otherArm.closestPointToPoint(sample,true,tmp);
    away.subVectors(sample,tmp);
    const gap=away.length();
    return (1-THREE.MathUtils.smoothstep(gap,1,2.1))/Math.max(.35,gap);
  }
  const yAxis=new THREE.Vector3(0,1,0);
  function pointAt(joint,child,from,to,weight){
    axis.subVectors(to,from).normalize().applyQuaternion(toWorld);
    joint.getWorldQuaternion(turn);
    tmp.copy(child.position).normalize().applyQuaternion(turn);
    joint.parent.getWorldQuaternion(parentQ).invert();
    const target=parentQ.multiply(handQ.setFromUnitVectors(tmp,axis)).multiply(turn);
    joint.quaternion.slerp(target,weight);
    joint.updateMatrixWorld(true);
  }
  const neutral=foreBind.clone().invert().multiply(handBind);
  function limitWrist(weight){
    const bend=neutral.angleTo(hand.quaternion);
    if(bend>1.63){
      hand.quaternion.slerp(neutral,1-1.63/bend);
    }
    hand.updateMatrixWorld(true);
    return weight;
  }
  return (matrix,anchor,pivot,nativeBones)=>{
    const gap=nativeBones[spec.bone].getWorldPosition(tmp).applyMatrix4(inverse.copy(pivot.matrixWorld).invert()).length();
    const contact=1-THREE.MathUtils.smoothstep(gap,5.25,8.25);
    if(!contact)return limitWrist(0);
    inverse.copy(matrix).invert();
    toWorld.setFromRotationMatrix(frame.extractRotation(matrix));
    upper.getWorldPosition(shoulder).applyMatrix4(inverse);
    // Bias the elbow away from the chest using the shoulder line, not a
    // fixed world axis. Preserve the pole of the animated arm when possible.
    outward.subVectors(shoulder,otherHand.parent.parent.getWorldPosition(tmp).applyMatrix4(inverse)).normalize();
    fore.getWorldPosition(pole).applyMatrix4(inverse).sub(shoulder).addScaledVector(outward,3.8);
    // Keep the forearms on separate sides of the prop in crossing poses.
    otherHand.parent.getWorldPosition(otherArm.start).applyMatrix4(inverse);
    otherHand.getWorldPosition(otherArm.end).applyMatrix4(inverse);
    gripPoint.copy(anchor);
    gripPoint.y-=.52*THREE.MathUtils.smoothstep(shoulder.distanceTo(anchor),l1+l2-.25,l1+l2+1)*THREE.MathUtils.smoothstep(anchor.y-shoulder.y,4,8);
    const raised=THREE.MathUtils.smoothstep(anchor.y-shoulder.y,3,8);
    pole.z+=4.8-8*raised;
    let angle=0,length;
    wrist.copy(gripPoint);
    for(let i=0;i<5;i++){
      length=reach.subVectors(wrist,shoulder).length();
      reach.normalize();
      const distance=THREE.MathUtils.clamp(length,Math.abs(l1-l2)+.01,l1+l2-.005);
      const along=(distance*distance+l1*l1-l2*l2)/(2*distance);
      elbow.copy(pole).addScaledVector(reach,-pole.dot(reach)).normalize()
        .multiplyScalar(Math.sqrt(Math.max(0,l1*l1-along*along))).add(shoulder).addScaledVector(reach,along);
      if(i===4){
        wrist.copy(shoulder).addScaledVector(reach,distance);
        break;
      }
      // Deflect the elbow and rotate the palm around the handle if the
      // animated right forearm would intersect the approaching left arm.
      const push=clearance(.62);
      pole.addScaledVector(away,3*push);
      const near=clearance(.91);
      const x=elbow.x-gripPoint.x+away.x*near*5;
      const z=elbow.z-gripPoint.z+away.z*near*5;
      angle=-Math.atan2(z,x)-.28+raised*.19;
      wrist.copy(wristOffset).applyAxisAngle(yAxis,angle).add(gripPoint);
    }
    const weight=contact*(1-THREE.MathUtils.smoothstep(length,l1+l2-.02,l1+l2+2.3));
    if(!weight)return limitWrist(0);
    pointAt(upper,fore,shoulder,elbow,weight);
    pointAt(fore,hand,elbow,wrist,weight);
    // Distribute axial twist up the forearm without moving the wrist.
    desired.setFromAxisAngle(yAxis,angle).multiply(rotation).premultiply(toWorld);
    turn.copy(desired).multiply(foreBind);
    tmp.copy(hand.position).normalize().applyQuaternion(turn);
    axis.copy(hand.position).normalize().applyQuaternion(fore.getWorldQuaternion(parentQ));
    turn.premultiply(handQ.setFromUnitVectors(tmp,axis));
    fore.quaternion.slerp(upper.getWorldQuaternion(parentQ).invert().multiply(turn),.61*weight);
    fore.updateMatrixWorld(true);
    fore.getWorldQuaternion(parentQ).invert();
    handQ.copy(desired).multiply(handBind).premultiply(parentQ);
    hand.quaternion.slerp(handQ,weight);
    return limitWrist(weight);
  };
}

export function createNativeCharacter(data,options={}){
  const {scale=.08,inPlace=true,interpolate=true,loadTextures=true}=options;
  // Actor-local override: never mutate cached animations shared by opponents.
  let activeAnimations=data.animations;
  const setCombatAnimations=(common=null,personal=null)=>{
    for(const [animation,index]of [[common,0],[personal,1]])if(animation&&(animation.boneCount!==data.animations[index].boneCount||animation.dummyCount!==data.animations[index].dummyCount))throw new Error('Combat animation skeleton mismatch');
    activeAnimations=common||personal?[common||data.animations[0],personal||data.animations[1]]:data.animations;
  };
  const setCommonAnimation=animation=>setCombatAnimations(animation,null);
  const characterName=NATIVE_CHARACTERS.find(c=>c.id===data.id)?.name??`角色${data.id}`;
  const group=new THREE.Group();group.name=`原版${characterName}`;
  group.userData={nativeCharacter:true,characterId:data.id,appearance:'original',sourceFormat:'SKC+BNC+AMB+POS',nativeScale:scale};
  const nativeSpace=new THREE.Group();group.add(nativeSpace);
  const byName=new Map(),boneNodes=[],dummyNodes=[],poseListeners=new Set();
  for(const entry of data.skeleton.entries){const bone=new THREE.Bone();bone.name=entry.name;bone.position.fromArray(entry.position);applyQuaternion(bone.quaternion,entry.quaternion);byName.set(entry.name,bone);(entry.kind==='bone'?boneNodes:dummyNodes).push(bone);}
  const resolve=name=>byName.get(name)||(/^b\d+$/.test(name)?boneNodes[Number(name.slice(1))]:/^d\d+$/.test(name)?dummyNodes[Number(name.slice(1))]:null);
  for(const entry of data.skeleton.entries){const node=byName.get(entry.name),parent=resolve(entry.parent);(parent||nativeSpace).add(node);}
  const motionBase=byName.get('d_base'),motionBaseRest=motionBase?.position.clone();
  const originalVisual=createSkinVisual(data.skin,data.path,{loadTextures});
  let mesh=originalVisual.mesh;mesh.name=`p${data.id}.skc`;nativeSpace.add(mesh);
  nativeSpace.updateMatrixWorld(true);const skeleton=new THREE.Skeleton(boneNodes);mesh.bind(skeleton);mesh.normalizeSkinWeights();
  const bindMatrix=mesh.bindMatrix.clone(),visuals=new Map([['original',originalVisual]]),pendingVisuals=new Map();
  let disposed=false,appearanceRequest=0,appearance='original',appearanceState={requested:'original',appearance:'original',available:true,complete:true,previewOnly:false,reason:null,label:`原版${characterName}`};
  let secondaryMotionEnabled=options.secondaryMotion!==false;
  const visualAttachments=new Map(),visualSockets=new Map();
  const socketMatrix=new THREE.Matrix4(),socketTarget=new THREE.Matrix4(),socketOffset=new THREE.Vector3(),socketPosition=new THREE.Vector3();
  function syncDisplayRig(){const visual=visuals.get(appearance);visual?.proportionalRig?.sync();visual?.skirtRig?.sync();visual?.skirtCollision?.sync();}
  function getVisualAttachmentMatrix(name,target=new THREE.Matrix4()){
    const host=resolve(name);if(!host)return null;
    target.copy(host.matrixWorld);
    const rig=visuals.get(appearance)?.proportionalRig;
    if(rig){
      let parent=host;while(parent&&!boneNodes.includes(parent))parent=parent.parent;
      const index=boneNodes.indexOf(parent);
      if(index>=0){socketOffset.setFromMatrixPosition(rig.bones[index].matrixWorld).sub(socketPosition.setFromMatrixPosition(parent.matrixWorld));target.setPosition(socketPosition.setFromMatrixPosition(host.matrixWorld).add(socketOffset));}
    }
    const grip=visuals.get(appearance)?.grip;
    if(grip&&!rig.restPose&&(name==='d_wpnR'||name==='d_wpnRP')){
      const pivot=resolve('d_wpnRP');
      if(pivot?.parent===boneNodes[grip.bone]&&(host===pivot||host.parent===pivot))grip.align(target.copy(host.matrixWorld),pivot,host);
    }
    return target;
  }
  function syncVisualAttachments(){
    const rig=visuals.get(appearance)?.proportionalRig;
    const grip=visuals.get(appearance)?.grip;
    if(grip){
      const pivot=resolve('d_wpnRP');
      let active=null;
      if(!rig.restPose&&pivot?.parent===boneNodes[grip.bone])for(const [model,entry] of visualAttachments){
        if(!model.parent||!model.visible)continue;
        if(dummyNodes.includes(model.parent))entry.name=model.parent.name;
        const host=resolve(entry.name);
        if(host===pivot||(entry.name==='d_wpnR'&&host?.parent===pivot)){active=entry;break;}
      }
      grip.equip(!!active,active?.weapon,active?.modelId);
      if(active?.weapon==='blade')grip.support(getVisualAttachmentMatrix('d_wpnR',socketTarget),pivot,boneNodes);
    }
    for(const [model,entry]of visualAttachments){
      if(!model.parent){visualAttachments.delete(model);continue;}
      if(dummyNodes.includes(model.parent))entry.name=model.parent.name;
      const host=resolve(entry.name);if(!host)continue;
      if(!rig){if(model.parent!==host)host.add(model);continue;}
      let socket=visualSockets.get(entry.name);
      if(!socket){socket=new THREE.Group();socket.name='source-display_'+entry.name;socket.matrixAutoUpdate=false;host.add(socket);visualSockets.set(entry.name,socket);}
      getVisualAttachmentMatrix(entry.name,socketTarget);
      socket.matrix.copy(socketMatrix.copy(host.matrixWorld).invert().multiply(socketTarget));socket.matrixWorldNeedsUpdate=true;
      if(model.parent!==socket)socket.add(model);socket.updateMatrixWorld(true);
    }
  }
  function registerVisualAttachment(model,name,weapon,modelId=model.name){
    visualAttachments.set(model,{name,weapon,modelId});
    syncDisplayRig();syncVisualAttachments();return model;
  }
  nativeSpace.rotation.x=-Math.PI/2;nativeSpace.scale.setScalar(scale);
  const animationState={pose:null,time:0,rate:1,loop:false,finished:false,external:false};
  const qa=new THREE.Quaternion(),qb=new THREE.Quaternion(),positionA=new THREE.Vector3(),positionB=new THREE.Vector3();
  let previousParentNames='',stateName='idle';const previousDummyParents=[];
  const sampleRoot=(source,frame)=>{
    const a=activeAnimations[Number(source)];if(!a)throw new Error('Invalid animation source');
    const f=clamp(Number(frame)||0,0,a.frameCount-1),lo=Math.floor(f),hi=Math.min(lo+1,a.frameCount-1),t=f-lo,o=a.frameOffset(lo)+8,p=a.frameOffset(hi)+8,v=a.view;
    return {x:THREE.MathUtils.lerp(v.getFloat32(o,true),v.getFloat32(p,true),t),y:THREE.MathUtils.lerp(v.getFloat32(o+4,true),v.getFloat32(p+4,true),t),z:THREE.MathUtils.lerp(v.getFloat32(o+8,true),v.getFloat32(p+8,true),t)};
  };
  // d_base is the authored scene-motion track, distinct from the pelvis.
  // Read it without moving the rendered skin or any weapon attachment.
  const sampleSceneMotion=(source,frame)=>{
    const a=activeAnimations[Number(source)],index=dummyNodes.indexOf(motionBase);
    if(!a||index<0)throw new Error('Native scene-motion track is absent');
    const f=clamp(Number(frame)||0,0,a.frameCount-1),lo=Math.floor(f),hi=Math.min(lo+1,a.frameCount-1),t=f-lo;
    const offset=20+a.boneCount*16+index*33+5,o=a.frameOffset(lo)+offset,p=a.frameOffset(hi)+offset,v=a.view;
    return {x:THREE.MathUtils.lerp(v.getFloat32(o,true),v.getFloat32(p,true),t),y:THREE.MathUtils.lerp(v.getFloat32(o+4,true),v.getFloat32(p+4,true),t),z:THREE.MathUtils.lerp(v.getFloat32(o+8,true),v.getFloat32(p+8,true),t)};
  };
  function readQ(v,o,q){q.set(v.getFloat32(o+4,true),v.getFloat32(o+8,true),v.getFloat32(o+12,true),v.getFloat32(o,true)).normalize();}
  function syncPosePresentation(pose) {
    syncDisplayRig();
    for (const listener of poseListeners) listener(pose);
    syncVisualAttachments();
  }
  function refreshRenderPose() {
    group.updateMatrixWorld(true);
    skeleton.update();
    syncPosePresentation({source:api.source,frame:api.frame});
  }
  function setPoseFrame(source,frame,frameOptions={}){
    if(!frameOptions.managed)animationState.external=true;
    const a=activeAnimations[Number(source)];if(!a||a.boneCount!==boneNodes.length||a.dummyCount!==dummyNodes.length)throw new Error('Animation does not match native skeleton');
    const f=clamp(Number(frame)||0,0,a.frameCount-1),lo=Math.floor(f),hi=Math.min(lo+1,a.frameCount-1),t=interpolate?f-lo:0,o=a.frameOffset(lo),p=a.frameOffset(hi),v=a.view;
    const root=sampleRoot(source,f),rootMotion=frameOptions.rootMotion??!inPlace;
    boneNodes[0].position.set(rootMotion?root.x:0,rootMotion?root.y:0,root.z);
    for(let i=0;i<boneNodes.length;i++){readQ(v,o+20+i*16,qa);readQ(v,p+20+i*16,qb);boneNodes[i].quaternion.copy(qa).slerp(qb,t);}
    const start=o+20+a.boneCount*16,next=p+20+a.boneCount*16;
    const {parents,signature}=frameParents(a,lo);
    if(signature!==previousParentNames){
      // 11120-11192 (刺雙側/双龙通臂掌) is the only range in the file whose
      // weapon dummies are keyed NULL; every other frame writes d3/d5. NULL
      // means "keep the current parent", not "detach": detaching drops the
      // daggers (and every d_wpnL/d_wpnR effect node) onto the actor root,
      // i.e. beneath the feet, while the authored offsets stay hand-relative.
      const defaults=parentDefaults(a);
      for(let i=0;i<dummyNodes.length;i++){
        const fallback=previousDummyParents[i]||defaults[i];
        const authored=parents[i]&&parents[i]!=='NULL'?parents[i]:fallback;
        const parent=authored?resolve(authored):null;previousDummyParents[i]=parent?authored:null;
        (parent||nativeSpace).add(dummyNodes[i]);
      }
      previousParentNames=signature;}
    for(let i=0;i<dummyNodes.length;i++){
      const x=start+i*33+5,y=next+i*33+5;
      positionA.set(v.getFloat32(x,true),v.getFloat32(x+4,true),v.getFloat32(x+8,true));positionB.set(v.getFloat32(y,true),v.getFloat32(y+4,true),v.getFloat32(y+8,true));dummyNodes[i].position.copy(positionA).lerp(positionB,t);
      // d_base carries scene displacement independently of the pelvis/root
      // bone. The host already moves the actor and its collision body. Keep
      // the whole skin/attachment tree in place, including during jump/fall;
      // retain the authored bone-local height and all rotations unchanged.
      if(!rootMotion&&dummyNodes[i]===motionBase)motionBase.position.copy(motionBaseRest);
      readQ(v,x+12,qa);readQ(v,y+12,qb);dummyNodes[i].quaternion.copy(qa).slerp(qb,t);
    }
    group.updateMatrixWorld(true);skeleton.update();api.source=Number(source);api.frame=f;
    syncPosePresentation({source:api.source,frame:f});return api;
  }
  const transformNodes=[...boneNodes,...dummyNodes],blendMatrix=new THREE.Matrix4(),nativeInverse=new THREE.Matrix4();
  let blendCache=null,poseSnapshotSerial=0;
  function snapshotTransforms(){
    group.updateMatrixWorld(true);
    nativeInverse.copy(nativeSpace.matrixWorld).invert();
    return transformNodes.map(node=>{
      const nativePosition=new THREE.Vector3(),nativeRotation=new THREE.Quaternion(),nativeScale=new THREE.Vector3();
      blendMatrix.multiplyMatrices(nativeInverse,node.matrixWorld).decompose(nativePosition,nativeRotation,nativeScale);
      return {position:node.position.clone(),quaternion:node.quaternion.clone(),parent:node.parent.name,nativePosition,nativeRotation};
    });
  }
  function capturePose(){return{source:api.source,frame:api.frame,snapshot:{id:++poseSnapshotSerial,transforms:snapshotTransforms()}};}
  function snapshotFrame(descriptor,frameOptions){
    if(descriptor.snapshot)return descriptor.snapshot.transforms;
    setPoseFrame(descriptor.source,descriptor.frame,frameOptions);
    return snapshotTransforms();
  }
  function setPoseBlend(from,to,weight,frameOptions={}){
    const alpha=clamp(Number(weight)||0,0,1),key=`${from.snapshot?.id??''}:${from.source}:${from.frame}:${to.source}:${to.frame}:${frameOptions.rootMotion??!inPlace}`;
    if(blendCache?.key!==key){
      const start=snapshotFrame(from,frameOptions),end=snapshotFrame(to,frameOptions);
      blendCache={key,start,end};
    }else setPoseFrame(to.source,to.frame,frameOptions);
    const {start,end}=blendCache,changed=[];
    for(let i=0;i<transformNodes.length;i++){
      const node=transformNodes[i],a=start[i],b=end[i];
      if(a.parent!==b.parent){changed.push(i);continue;}
      node.position.copy(a.position).lerp(b.position,alpha);node.quaternion.copy(a.quaternion).slerp(b.quaternion,alpha);
    }
    group.updateMatrixWorld(true);
    // Native animation may reparent a weapon dummy. Interpolate it in native
    // model space, then convert into its target parent, so it cannot teleport.
    for(const i of changed){
      const node=transformNodes[i],a=start[i],b=end[i];
      positionA.copy(a.nativePosition).lerp(b.nativePosition,alpha);qa.copy(a.nativeRotation).slerp(b.nativeRotation,alpha);
      blendMatrix.compose(positionA,qa,new THREE.Vector3(1,1,1)).premultiply(nativeSpace.matrixWorld);
      nativeInverse.copy(node.parent.matrixWorld).invert();blendMatrix.premultiply(nativeInverse).decompose(node.position,node.quaternion,node.scale);
      node.updateMatrixWorld(true);
    }
    group.updateMatrixWorld(true);skeleton.update();api.source=Number(to.source);api.frame=to.frame;
    syncPosePresentation({source:api.source,frame:api.frame,blend:{from,to,weight:alpha}});return api;
  }
  function playPose(poseId,{loop,rate=1,restart=false}={}){
    const pose=data.poses[typeof poseId==='string'&&!/^\d+$/.test(poseId)?NATIVE_POSES[poseId]:Number(poseId)];if(!pose)return false;
    if(animationState.pose?.id===pose.id&&!restart&&!animationState.external)return true;
    Object.assign(animationState,{pose,time:0,rate,loop:loop??pose.loopStart!==null,finished:false,external:false});setPoseFrame(pose.source,pose.start,{managed:true});return true;
  }
  function update(dt,state){
    if(state&&typeof state==='object'&&state.source!==undefined&&state.frame!==undefined){setPoseFrame(state.source,state.frame,state);animationState.external=true;updateSecondaryMotion(dt);return;}
    if(state!==undefined){const next=typeof state==='string'?state:state.pose??state.state;if(next!==undefined){const poseId=typeof next==='number'?next:(NATIVE_POSES[next]??(/^\d+$/.test(String(next))?Number(next):NATIVE_POSES.idle));if(String(next)!==stateName||animationState.pose?.id!==poseId||animationState.external){stateName=String(next);playPose(poseId,{loop:typeof state==='object'?state.loop:undefined,rate:typeof state==='object'?state.rate??1:1,restart:animationState.external});}}}
    if(!animationState.pose||animationState.external){updateSecondaryMotion(dt);return;}
    const pose=animationState.pose,a=activeAnimations[pose.source];animationState.time+=Math.max(0,dt)*animationState.rate;
    let frame=pose.start+animationState.time*a.fps;
    if(frame>pose.end){if(animationState.loop){const begin=pose.loopStart??pose.start,end=pose.loopEnd??pose.end;frame=begin+(frame-begin)%Math.max(1,end-begin+1);}else{frame=pose.end;animationState.finished=true;}}
    setPoseFrame(pose.source,frame,{managed:true});
    updateSecondaryMotion(dt);
  }
  function updateSecondaryMotion(dt,settings={}){syncDisplayRig();visuals.get(appearance)?.secondaryMotion?.update(dt,settings);syncVisualAttachments();}
  function resetSecondaryMotion(){visuals.get(appearance)?.secondaryMotion?.reset();}
  function setSecondaryMotionEnabled(enabled){secondaryMotionEnabled=!!enabled;const visual=visuals.get(appearance);visual?.secondaryMotion?.setEnabled(secondaryMotionEnabled&&!visual.proportionalRig?.restPose);}
  function applyVisual(key){
    const next=visuals.get(key).mesh;if(next!==mesh){mesh.removeFromParent();mesh=next;nativeSpace.add(mesh);group.updateMatrixWorld(true);skeleton.update();}
    appearance=key;group.userData.appearance=key;group.userData.sourceFormat=key!=='original'?'Blender JSON+BNC+AMB+POS':'SKC+BNC+AMB+POS';group.name=key==='original'?`原版${characterName}`:(visuals.get(key).manifest.label??NATIVE_APPEARANCES[key].label);
    syncDisplayRig();syncVisualAttachments();
    const visual=visuals.get(key);visual.secondaryMotion?.setEnabled(secondaryMotionEnabled&&!visual.proportionalRig?.restPose);
  }
  async function setAppearance(requested='original',{allowIncomplete=false}={}){
    requested=resolveCharacterAppearance(requested);
    if(!Object.hasOwn(NATIVE_APPEARANCES,requested))throw new Error('Unknown character appearance');
    const request=++appearanceRequest;
    if(disposed)return {...appearanceState,reason:'角色已释放'};
    if(requested==='original'){
      applyVisual('original');appearanceState={requested,appearance,available:true,complete:true,previewOnly:false,reason:null,label:`原版${characterName}`};return {...appearanceState};
    }
    let requestedCompleteness=null;
    try{
      // Completeness gates game adoption even if a previous explicit workshop
      // preview already cached this mesh. A texture override does not supply a
      // missing source face mesh, and preview permission is never persistent.
      const asset=visuals.has(requested)?null:await loadEnhancedCharacterData(data.id,requested);
      if(disposed||request!==appearanceRequest)return {...appearanceState};
      const manifest=visuals.get(requested)?.manifest||asset.manifest;
      requestedCompleteness=appearanceCompleteness(manifest);
      if(!requestedCompleteness.complete&&allowIncomplete!==true)throw new Error(requestedCompleteness.reason);
      if(!pendingVisuals.has(requested)&&!visuals.has(requested))pendingVisuals.set(requested,(async()=>{
        validateEnhancedSkin(asset.skin,boneNodes.length);
        if(disposed)return null;
        const visual=createSkinVisual(asset.skin,asset.path,{enhanced:true,loadTextures});visual.mesh.name=`p${data.id}.blender-${requested}`;visual.manifest=asset.manifest;
        // Reuse the original binding transform as well as the live skeleton.
        // Binding from the actor's current animated pose would deform the mesh.
        try{
          if(asset.skin.bodyRig)visual.proportionalRig=createProportionalRig({rig:asset.skin.bodyRig,nativeBones:boneNodes,nativeSpace});
          const displayBones=visual.proportionalRig?.bones||boneNodes;
          let displaySkeleton=visual.proportionalRig?.skeleton||skeleton;
          if(asset.skin.skirtRig){visual.skirtRig=createSkirtRig({spec:asset.skin.skirtRig,bones:displayBones,baseSkeleton:displaySkeleton,meshSpace:nativeSpace,restPose:()=>visual.proportionalRig?.restPose});displaySkeleton=visual.skirtRig.skeleton;}
          if(asset.skin.secondaryMotion)visual.secondaryMotion=createHairSprings({rig:asset.skin.secondaryMotion,nativeBones:displayBones,nativeSkeleton:displaySkeleton,root:group});
          visual.mesh.bind(visual.secondaryMotion?.skeleton||displaySkeleton,bindMatrix);visual.mesh.normalizeSkinWeights();
          if(asset.skin.gripPose)visual.grip=createGripPose(visual.mesh,visual.proportionalRig,asset.skin.gripPose);
          if(asset.skin.skirtCollision)visual.skirtCollision=createSkirtCollision({spec:asset.skin.skirtCollision,mesh:visual.mesh,bones:displayBones,restPose:()=>visual.proportionalRig?.restPose});
        }catch(error){visual.dispose();throw error;}
        try{await visual.ready;}catch(error){visual.dispose();throw error;}
        if(disposed){visual.dispose();return null;}visuals.set(requested,visual);return visual;
      })().finally(()=>pendingVisuals.delete(requested)));
      await pendingVisuals.get(requested);
      if(disposed||request!==appearanceRequest)return {...appearanceState};
      applyVisual(requested);appearanceState={requested,appearance,available:true,complete:requestedCompleteness.complete,previewOnly:!requestedCompleteness.complete,completeness:requestedCompleteness.completeness,reason:requestedCompleteness.reason,label:visuals.get(requested).manifest.label??NATIVE_APPEARANCES[requested].label,stats:visuals.get(requested).manifest.stats??null};
    }catch(error){
      if(disposed||request!==appearanceRequest)return {...appearanceState};
      const current=visuals.get(appearance);
      appearanceState={requested,appearance,available:false,complete:requestedCompleteness?.complete??false,previewOnly:false,completeness:requestedCompleteness?.completeness??null,reason:error.message,label:appearance==='original'?`原版${characterName}`:(current?.manifest.label??NATIVE_APPEARANCES[appearance].label)};
    }
    return {...appearanceState};
  }
  const api={nativeCharacterId:data.id,group,get mesh(){return mesh;},skeleton,bones:boneNodes,dummies:dummyNodes,nativeSpace,poses:data.poses,combatPoses:data.combatPoses,animations:data.animations,setCommonAnimation,setCombatAnimations,source:1,frame:1,onPoseUpdate(listener){poseListeners.add(listener);return()=>poseListeners.delete(listener);},update,updateSecondaryMotion,resetSecondaryMotion,setSecondaryMotionEnabled,get secondaryMotionStatus(){return visuals.get(appearance)?.secondaryMotion?.status||{available:false,enabled:false};},getSecondaryMotionSnapshot(){return visuals.get(appearance)?.secondaryMotion?.snapshot()||[];},playPose,setPoseFrame,setPoseBlend,capturePose,sampleRoot,sampleSceneMotion,setAppearance,get appearance(){return appearance;},get appearanceStatus(){return {...appearanceState};},getAttachment:name=>byName.get(name)||resolve(name),getVisualAttachmentMatrix,registerVisualAttachment,setSourceRestPose(value){const visual=visuals.get(appearance),rig=visual?.proportionalRig;if(!rig)return false;rig.setRestPose(value);visual.skirtRig?.sync();visual.skirtCollision?.sync();visual.secondaryMotion?.setEnabled(!value&&secondaryMotionEnabled);syncVisualAttachments();return true;},get sourceRestAvailable(){return !!visuals.get(appearance)?.proportionalRig;},get sourceRestPose(){return visuals.get(appearance)?.proportionalRig?.restPose||false;},getSkirtCollisionSnapshot(){return visuals.get(appearance)?.skirtCollision?.snapshot()||[];},getVisualVertexPosition(index,target=new THREE.Vector3()){target.fromBufferAttribute(mesh.geometry.attributes.position,index);mesh.applyBoneTransform(index,target);visuals.get(appearance)?.skirtCollision?.project(index,target);return target;},get finished(){return animationState.finished;},get currentPose(){return animationState.pose?.id??null;},getAttachmentPosition(name,target=new THREE.Vector3()){return resolve(name)?.getWorldPosition(target)||null;},dispose(){if(disposed)return;disposed=true;++appearanceRequest;blendCache=null;poseListeners.clear();for(const visual of visuals.values())visual.dispose();visuals.clear();visualAttachments.clear();visualSockets.clear();skeleton.dispose();group.removeFromParent();}};
  api.refreshRenderPose = refreshRenderPose;
  api.ready=originalVisual.ready.then(async()=>{if(options.appearance&&options.appearance!=='original'&&appearanceRequest===0)await setAppearance(options.appearance);});
  playPose(0,{loop:true});return api;
}

export async function loadNativeCharacter(id=0,options={}){const data=await cachedData(id),character=createNativeCharacter(data,options);try{await character.ready;return character;}catch(error){character.dispose();throw error;}}
export const loadNativeCharacterData=cachedData;
