import * as THREE from './vendor/three.module.js';
const vec=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
export function validateSkirtRig(spec,nativeCount=30){
  if(!spec)return 0;
  if(spec.schema!==1||!Number.isInteger(spec.panels)||spec.panels<6||spec.panels>16||!Number.isInteger(spec.pelvis)||spec.pelvis<0||spec.pelvis>=nativeCount||!vec(spec.pivot)||!Number.isFinite(spec.maxAngle)||spec.maxAngle<=0||spec.maxAngle>1.5||!Number.isFinite(spec.restFlare)||spec.restFlare<0||spec.restFlare>.6||!Array.isArray(spec.legs)||spec.legs.length!==2||spec.legs.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(i=>!Number.isInteger(i)||i<0||i>=nativeCount)))throw new Error('Invalid skirt panel rig');
  if(spec.maxLegTilt!==undefined&&(!Number.isFinite(spec.maxLegTilt)||spec.maxLegTilt<.8||spec.maxLegTilt>1.5))throw new Error('Invalid skirt leg tilt');
  if(spec.armClearance!==undefined&&(!Array.isArray(spec.armClearance)||spec.armClearance.length!==2||
    spec.armClearance.some(a=>!Array.isArray(a)||a.length!==5||a.slice(0,3).some(i=>!Number.isInteger(i)||i<0||i>=nativeCount)||![1,-1].includes(a[3])||!vec(a[4]))))throw new Error('Invalid skirt arm clearance');
  const heel=spec.heelClearance;
  if(heel!==undefined&&(!Number.isFinite(heel?.limit)||!Array.isArray(heel.ankles)||heel.ankles.length!==2||
    heel.ankles.some(i=>!Number.isInteger(i)||i<0||i>=nativeCount)))throw new Error('Invalid heel clearance');
  return spec.panels;
}
// Keep the visible forearms outside the moving skirt. Work in the pelvis
// frame so an identical pose gives the same correction at any world heading.
function createArmClearance(spec,bones,legs,baseSkeleton){
  const arms=spec.armClearance;
  if(!arms)return null;
  for(const [upper,elbow,wrist] of arms){
    if(bones[wrist].parent!==bones[elbow]||bones[elbow].parent!==bones[upper])throw new Error('Invalid display arm chain');
  }
  const hips=legs.map(()=>new THREE.Vector3());
  // The palm can bend independently of the forearm. Include its centre
  // at the authored rotation in each pass.
  const offsets=arms.map(([,,w,,centre])=>new THREE.Vector3().fromArray(centre)
    .applyMatrix4(baseSkeleton.boneInverses[w]));
  const palmOffset=new THREE.Vector3();
  const shoulder=new THREE.Vector3(),elbow=new THREE.Vector3(),wrist=new THREE.Vector3();
  const p=new THREE.Vector3(),d=new THREE.Vector3(),best=new THREE.Vector3();
  const axis=new THREE.Vector3(),arm=new THREE.Vector3(),correction=new THREE.Quaternion();
  const world=new THREE.Matrix4(),parent=new THREE.Quaternion(),hand=new THREE.Quaternion();
  const smooth=(a,b,x)=>THREE.MathUtils.smoothstep(x,a,b);
  return inverse=>{
    world.copy(inverse).invert();
    spec.legs.forEach(([thigh],k)=>bones[thigh].getWorldPosition(hips[k]).applyMatrix4(inverse));
    for(let index=0;index<arms.length;index++){
      const [u,e,w,side]=arms[index];
      const upper=bones[u];
      upper.getWorldPosition(shoulder).applyMatrix4(inverse);
      bones[w].getWorldQuaternion(hand);
      bones[w].getWorldPosition(wrist).applyMatrix4(inverse);
      palmOffset.copy(offsets[index]).applyMatrix4(bones[w].matrixWorld).applyMatrix4(inverse).sub(wrist);
      // Allow the free arm more travel than the sword arm.
      const limit=side>0 ? .67 : .57;
      let moved=false,total=0;
      for(let pass=0;pass<4;pass++){
        bones[e].getWorldPosition(elbow).applyMatrix4(inverse);
        bones[w].getWorldPosition(wrist).applyMatrix4(inverse);
        let largest=0;best.set(0,0,0);
        for(let i=-2;i<=7;i++){
          if(i<0)p.lerpVectors(elbow,shoulder,-i*.2);
          else if(i>5)p.copy(wrist).addScaledVector(palmOffset,(i-5)*.68);
          else p.lerpVectors(elbow,wrist,i*.2);
          if(p.z>27.3||p.z<16.6)continue;
          const dz=THREE.MathUtils.clamp(26.4-p.z,0,9);
          const width=3.16+.29*dz,depth=2.1+.22*dz;
          const x=p.x/width,y=(p.y-spec.pivot[1])/depth;
          const contact=smooth(16.6,18.5,p.z)*(1-smooth(26.15,27.3,p.z));
          const margin=i>=5 ? 1.04 : i<=0 ? 1.33 : 1.02;
          let push=(margin+(1-Math.hypot(x,y))*depth)*contact;
          d.set(x/width,y/depth,0).normalize();
          // The raised panel also has to clear the near thigh.
          for(let k=0;k<legs.length;k++){
            const l=legs[k],ox=p.x-hips[k].x,oy=p.y-hips[k].y,oz=p.z-hips[k].z;
            // Estimate the panel flare along this radial direction, including
            // raised fabric spanning the gap between two moving thighs.
            const reach=Math.hypot(p.x,p.y-spec.pivot[1]);
            const radial=(l.x*p.x+l.y*(p.y-spec.pivot[1]))/Math.max(.01,reach);
            if(radial>0){
              const lift=Math.max(0,Math.atan2(radial,-l.z)-spec.restFlare);
              const along=Math.min(7.7,Math.max(0,spec.pivot[2]-p.z));
              const extent=Math.min(3.15+along*(.22+Math.tan(lift)),4.55+4.25*Math.sin(lift));
              const gap=(extent+margin-reach+.47)*contact*smooth(0,.36,lift);
              if(gap>push){push=gap;d.set(p.x,p.y-spec.pivot[1],0).normalize();}
            }
            const t=THREE.MathUtils.clamp((ox*l.x+oy*l.y+oz*l.z)/Math.max(1e-8,l.lengthSq()),0,.79);
            const dx=ox-l.x*t,dy=oy-l.y*t,dz=oz-l.z*t;
            const penetration=(2.62-.8*t+margin-Math.hypot(dx,dy,dz))*contact;
            if(penetration>push){push=penetration;d.set(dx,dy,dz).normalize();}
          }
          if(push<=0)continue;
          arm.subVectors(p,shoulder);
          const angle=push/Math.max(arm.length(),3);
          d.x+=side*.08;
          axis.crossVectors(arm,d);
          // Combine contacts so sliding across two panels won't switch
          // the shoulder rotation abruptly between competing directions.
          if(axis.lengthSq()>1e-6){
            best.addScaledVector(axis.normalize(),angle*angle);
            largest=Math.max(largest,angle);
          }
        }
        if(best.lengthSq()<1e-12||largest<.001||total>=limit)break;
        const angle=Math.min(largest*1.12,limit-total);total+=angle;
        best.transformDirection(world);
        upper.parent.getWorldQuaternion(parent).invert();
        best.applyQuaternion(parent);
        upper.quaternion.premultiply(correction.setFromAxisAngle(best,angle));
        upper.updateMatrixWorld(true);moved=true;
      }
      // Keep the authored hand rotation and weapon direction.
      if(moved){
        bones[w].parent.getWorldQuaternion(parent).invert();
        bones[w].quaternion.copy(parent).multiply(hand);
        bones[w].updateMatrixWorld(true);
      }
    }
  };
}

// A small set of display bones lifts the skirt panels with each thigh. The
// original combat skeleton is never altered and source-rest viewing is exact.
export function createSkirtRig({spec,bones,baseSkeleton,meshSpace,restPose=()=>false}){
  validateSkirtRig(spec,bones.length);
  const pivot=new THREE.Vector3().fromArray(spec.pivot),restWorld=new THREE.Matrix4().makeTranslation(...spec.pivot),panels=[],restLocal=new THREE.Matrix4().multiplyMatrices(baseSkeleton.boneInverses[spec.pelvis],restWorld);
  const baseRotation=new THREE.Quaternion(),position=new THREE.Vector3(),scale=new THREE.Vector3();restLocal.decompose(position,baseRotation,scale);
  for(let i=0;i<spec.panels;i++){const b=new THREE.Bone();b.name='skirt-panel_'+i;b.position.copy(position);b.quaternion.copy(baseRotation);bones[spec.pelvis].add(b);panels.push(b);}
  const skeleton=new THREE.Skeleton([...bones,...panels],[...baseSkeleton.boneInverses.map(m=>m.clone()),...panels.map(()=>restWorld.clone().invert())]);
  const delta=new THREE.Matrix4(),inverse=new THREE.Matrix4(),a=new THREE.Vector3(),b=new THREE.Vector3(),axis=new THREE.Vector3(),rotation=new THREE.Quaternion();
  const legs=spec.legs.map(()=>new THREE.Vector3());let disposed=false;
  const clearArms=createArmClearance(spec,bones,legs,baseSkeleton);
  function sync(){
    if(disposed)return;
    delta.copy(meshSpace.matrixWorld).invert().multiply(bones[spec.pelvis].matrixWorld).multiply(baseSkeleton.boneInverses[spec.pelvis]);inverse.copy(delta).invert().multiply(meshSpace.matrixWorld.clone().invert());
    // Retarget deep knee tucks to this short skirt: limit only the display
    // thigh swing. Native action bones, root motion and weapon sockets stay intact.
    if(spec.maxLegTilt&&!restPose())for(const pair of spec.legs){
      const thigh=bones[pair[0]],knee=bones[pair[1]];
      thigh.getWorldPosition(a);knee.getWorldPosition(b);
      const worldDirection=b.clone().sub(a).normalize(),localDirection=b.clone().applyMatrix4(inverse).sub(a.clone().applyMatrix4(inverse)).normalize();
      const tilt=Math.atan2(Math.hypot(localDirection.x,localDirection.y),-localDirection.z);
      if(tilt>spec.maxLegTilt){
        const lateral=Math.hypot(localDirection.x,localDirection.y),x=lateral>1e-5?localDirection.x/lateral:0,y=lateral>1e-5?localDirection.y/lateral:-1;
        const target=new THREE.Vector3(x*Math.sin(spec.maxLegTilt),y*Math.sin(spec.maxLegTilt),-Math.cos(spec.maxLegTilt)).transformDirection(inverse.clone().invert());
        const change=new THREE.Quaternion().setFromUnitVectors(worldDirection,target),parent=thigh.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        thigh.quaternion.copy(parent.multiply(change.multiply(thigh.getWorldQuaternion(new THREE.Quaternion()))));thigh.updateMatrixWorld(true);
      }
    }
    // Limit deep heel tucks behind the hem without shortening the skirt.
    if(spec.heelClearance&&!restPose())spec.legs.forEach((pair,i)=>{
      const shin=bones[pair[1]],ankle=bones[spec.heelClearance.ankles[i]];
      shin.getWorldPosition(a).applyMatrix4(inverse);
      ankle.getWorldPosition(b).applyMatrix4(inverse);
      const excess=b.z-spec.heelClearance.limit;
      if(excess<=0||b.y<=-3)return;
      const direction=b.clone().sub(a),horizontal=Math.hypot(direction.x,direction.y);
      if(horizontal<1e-4)return;
      const bend=Math.min(.3,excess/horizontal)*THREE.MathUtils.smoothstep(b.y,-3,.5);
      axis.set(-direction.y,direction.x,0).normalize().transformDirection(inverse.clone().invert());
      axis.applyQuaternion(shin.parent.getWorldQuaternion(rotation).invert());
      shin.quaternion.premultiply(rotation.setFromAxisAngle(axis,bend));
      shin.updateMatrixWorld(true);
    });
    spec.legs.forEach((pair,i)=>{bones[pair[0]].getWorldPosition(a).applyMatrix4(inverse);bones[pair[1]].getWorldPosition(b).applyMatrix4(inverse);legs[i].subVectors(b,a);});
    for(let i=0;i<panels.length;i++){
      const theta=i*Math.PI*2/panels.length,x=Math.cos(theta),y=Math.sin(theta);let angle=0;
      if(!restPose())for(const leg of legs){const radial=leg.x*x+leg.y*y;const lateral=Math.hypot(leg.x,leg.y);if(radial>0&&lateral>1e-5)angle=Math.max(angle,(Math.atan2(lateral,-leg.z)-spec.restFlare)*Math.pow(radial/lateral,1.5));}
      angle=THREE.MathUtils.clamp(angle,0,spec.maxAngle);axis.set(y,-x,0);rotation.setFromAxisAngle(axis,angle);panels[i].quaternion.copy(baseRotation).multiply(rotation);panels[i].updateMatrixWorld(true);
    }
    if(clearArms&&!restPose())clearArms(inverse);
    skeleton.update();
  }
  sync();return{skeleton,bones:[...bones,...panels],sync,dispose(){if(disposed)return;disposed=true;for(const p of panels)p.removeFromParent();skeleton.dispose();}};
}
