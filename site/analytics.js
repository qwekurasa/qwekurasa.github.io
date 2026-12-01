fetch('analytics.json').then(response=>{
  if(response.ok)return response.json();
}).then(config=>{
  if(location.protocol!=='https:'||location.hostname!=='qwekurasa.github.io'||!/^[a-z0-9][a-z0-9-]{0,62}$/.test(config?.siteCode||''))return;
  const tracker=document.createElement('script');
  tracker.async=true;
  tracker.src='https://gc.zgo.at/count.js';
  tracker.dataset.goatcounter='https://'+config.siteCode+'.goatcounter.com/count';
  document.head.append(tracker);
}).catch(()=>{});
