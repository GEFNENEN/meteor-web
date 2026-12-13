import * as THREE from './vendor/three.module.js';

export function configureSourceMaterial(material,spec){
  if(spec.shadowSide==='front')material.shadowSide=THREE.FrontSide;
  if(spec.hairSurface){material.anisotropy=spec.anisotropy??.35;material.specularIntensity=.4;}
  else if(spec.skinSurface&&material.isMeshPhysicalMaterial){material.specularIntensity=.35;material.roughness=spec.roughnessMap?1:(spec.roughness??.6);}
  else if(spec.fabricSheen>0&&material.isMeshPhysicalMaterial){
    material.sheen=THREE.MathUtils.clamp(spec.fabricSheen,0,1);
    material.sheenRoughness=.68;
    material.sheenColor.setRGB(.68,.47,.52);
    material.specularIntensity=.38;
  }
  const tint=spec.vertexColorTint;
  const localTint=material.vertexColors&&Array.isArray(tint)&&tint.length===3&&tint.every(Number.isFinite);
  // One attribute can carry several independent Blender masks; the descriptor
  // names which channel this slot reads (R by default, G for the neck rim).
  const preserveDark=localTint&&spec.preserveDarkDetail===true;
  const tintChannel=['r','g','b'].includes(spec.vertexColorChannel)?spec.vertexColorChannel:'r';
  // A Blender Mix Shader between the Principled surface and an Emission of the
  // same colour is not a colour change, it is a flat fill in the masked zone.
  // Carry it as emissive modulated by the mask so the crease stops self-shadowing.
  const maskedEmission=material.vertexColors&&spec.vertexColorEmissive===true;
  if(maskedEmission){
    material.emissive.setHex(Number.isFinite(spec.emissive)?spec.emissive:0xffffff);
    material.emissiveIntensity=Number.isFinite(spec.emissiveIntensity)?Math.max(0,spec.emissiveIntensity):1;
  }
  if(spec.normalEncoding!=='unity-rg-or-ag'&&spec.roughnessChannel!=='r'&&!localTint&&!maskedEmission)return;
  material.customProgramCacheKey=()=>`source-material:${spec.normalEncoding||'rgb'}:${spec.roughnessChannel||'g'}:${localTint?`tint-${tintChannel}${preserveDark?'-detail':''}`:'color'}:${maskedEmission?`emit-${tintChannel}`:'solid'}`;
  material.onBeforeCompile=shader=>{
    if(maskedEmission){
      shader.fragmentShader=shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.${tintChannel};`,
      );
      // The attribute carries a mask, not a colour: every channel is zero outside
      // the masked band. Left alone, three's color_fragment would multiply that
      // zero into diffuse and blacken the whole slot, so drop the multiply and
      // keep the attribute purely as a gate for the emission above.
      if(!localTint)shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','');
    }
    if(localTint){
      // Blend the local skin tone after sampling the unmodified source map. The
      // channel stores the original Blender attribute weight for this slot.
      shader.uniforms.sourceLocalTint={value:new THREE.Vector3().fromArray(tint)};
      // Green protects dark linework under the skin tint. Test the sampled
      // texel so an antialiased brow keeps its shape across triangle edges.
      const amount=preserveDark
        ? 'vColor.r * mix(1.0, smoothstep(0.15, 0.64, diffuseColor.r), vColor.g)'
        : 'vColor.'+tintChannel;
      shader.fragmentShader='uniform vec3 sourceLocalTint;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',
        `diffuseColor.rgb = mix( diffuseColor.rgb, sourceLocalTint, ${amount} );`,
      );
    }
    if(spec.normalEncoding==='unity-rg-or-ag'){
      const chunk=THREE.ShaderChunk.normal_fragment_maps.replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec4 sourcePackedNormal = texture2D( normalMap, vNormalMapUv );\n vec2 sourceNormalXY = vec2( sourcePackedNormal.r * sourcePackedNormal.a, sourcePackedNormal.g ) * 2.0 - 1.0;\n vec3 mapN = vec3( sourceNormalXY, sqrt( max( 1.0 - dot( sourceNormalXY, sourceNormalXY ), 0.0 ) ) );'
      );
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',chunk);
    }
    if(spec.roughnessChannel==='r')shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',THREE.ShaderChunk.roughnessmap_fragment.replace('texelRoughness.g','texelRoughness.r'));
  };
}
