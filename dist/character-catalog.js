export const DEFAULT_CHARACTER_APPEARANCE = 'liuxi-one';
export const resolveCharacterAppearance = id => id === 'liuchao-body-trial' ? 'liuchao-yuzuha' : id === 'doujie-clipping' ? 'doubao' : id;
export const NATIVE_APPEARANCES=Object.freeze({
  'liuxi-one':Object.freeze({id:'liuxi-one',label:'琉汐-一',characterId:0,assetPath:'./assets/enhanced/liuxi-one/',assetRevision:'liuxi-one-70b59de83e1c'}),
  'liuchao-mint':Object.freeze({id:'liuchao-mint',label:'琉潮-二',characterId:0,assetPath:'./assets/enhanced/liuchao-mint/',assetRevision:'wardrobe-b688f117ce7d'}),
  'liuchao-wedding':Object.freeze({id:'liuchao-wedding',label:'琉潮-三',characterId:0,assetPath:'./assets/enhanced/liuchao-wedding/',assetRevision:'wardrobe-8bcd42861c45'}),
  'liuchao-yuzuha':Object.freeze({id:'liuchao-yuzuha',label:'琉潮-四',characterId:0,assetPath:'./assets/enhanced/liuchao-yuzuha/',assetRevision:'liuchao-yuzuha-57749c61dd40'}),
  original:Object.freeze({id:'original',label:'原版人物',characterId:null}),
  hutao:Object.freeze({id:'hutao',label:'YS-胡桃 · 模型适配',characterId:0,assetPath:'./assets/enhanced/hutao/'}),
  doubao:Object.freeze({id:'doubao',label:'豆包',characterId:0,assetPath:'./assets/enhanced/doubao/',assetRevision:'doubao-ee2d365fdb30'}),
  ganyu:Object.freeze({id:'ganyu',label:'甘雨 · 模型适配',characterId:0,assetPath:'./assets/enhanced/ganyu/'}),
  yaemiko:Object.freeze({id:'yaemiko',label:'八重神子 · 模型适配',characterId:0,assetPath:'./assets/enhanced/yaemiko/'}),
  shogun:Object.freeze({id:'shogun',label:'雷电将军 · 模型适配',characterId:0,assetPath:'./assets/enhanced/shogun/'}),
  lumine:Object.freeze({id:'lumine',label:'荧 · 模型适配',characterId:0,assetPath:'./assets/enhanced/lumine/'}),
  aether:Object.freeze({id:'aether',label:'空 · 模型适配',characterId:0,assetPath:'./assets/enhanced/aether/'}),
  furina:Object.freeze({id:'furina',label:'芙宁娜 · 模型适配',characterId:0,assetPath:'./assets/enhanced/furina/'}),
  keqing:Object.freeze({id:'keqing',label:'刻晴 · 模型适配',characterId:0,assetPath:'./assets/enhanced/keqing/'}),
  ningguang:Object.freeze({id:'ningguang',label:'凝光 · 纱中幽兰',characterId:0,assetPath:'./assets/enhanced/ningguang/'}),
  'lengyan-new':Object.freeze({id:'lengyan-new',label:'冷燕-新',characterId:0,assetPath:'./assets/enhanced/lengyan-new/',assetRevision:'lengyan-new-5f8713067dbb'}),
  'xinghun-new':Object.freeze({id:'xinghun-new',label:'孟星魂-新',characterId:0,assetPath:'./assets/enhanced/xinghun-new/',assetRevision:'xinghun-new-568235ec43ea'}),
  wukong:Object.freeze({id:'wukong',label:'悟空',characterId:0,assetPath:'./assets/enhanced/wukong/',assetRevision:'wukong-5d7ce89dfbe1'})
});
export const NATIVE_CHARACTERS=Object.freeze([{"id":0,"name":"孟星魂","portrait":"./assets/original/characters/portraits/p0.jpg"},{"id":1,"name":"冷燕","portrait":"./assets/original/characters/portraits/p1.jpg"},{"id":2,"name":"铁胡子","portrait":"./assets/original/characters/portraits/p2.jpg"},{"id":3,"name":"破空","portrait":"./assets/original/characters/portraits/p3.jpg"},{"id":4,"name":"夜猫子","portrait":"./assets/original/characters/portraits/p4.jpg"},{"id":5,"name":"冯浩","portrait":"./assets/original/characters/portraits/p5.jpg"},{"id":6,"name":"孙剑","portrait":"./assets/original/characters/portraits/p6.jpg"},{"id":7,"name":"萧安","portrait":"./assets/original/characters/portraits/p7.jpg"},{"id":8,"name":"子与","portrait":"./assets/original/characters/portraits/p8.jpg"},{"id":9,"name":"王强","portrait":"./assets/original/characters/portraits/p9.jpg"},{"id":10,"name":"无名","portrait":"./assets/original/characters/portraits/p10.jpg"},{"id":11,"name":"叶翔","portrait":"./assets/original/characters/portraits/p11.jpg"},{"id":12,"name":"小何","portrait":"./assets/original/characters/portraits/p12.jpg"},{"id":13,"name":"凤凰","portrait":"./assets/original/characters/portraits/p13.jpg"},{"id":14,"name":"石群","portrait":"./assets/original/characters/portraits/p14.jpg"},{"id":15,"name":"屠城","portrait":"./assets/original/characters/portraits/p15.jpg"},{"id":16,"name":"范璇","portrait":"./assets/original/characters/portraits/p16.jpg"},{"id":17,"name":"高寄萍","portrait":"./assets/original/characters/portraits/p17.jpg"},{"id":18,"name":"孙玉伯","portrait":"./assets/original/characters/portraits/p18.jpg"},{"id":19,"name":"律香川","portrait":"./assets/original/characters/portraits/p19.jpg"},{"id":20,"name":"天纱侍女","portrait":null,"sourceModelId":46}]);
