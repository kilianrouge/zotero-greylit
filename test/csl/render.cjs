const CSL = require('citeproc'); const fs = require('fs');
const style = fs.readFileSync(__dirname+'/apa.csl','utf8');
const items = {
 a: {id:'a', type:'report', title:'Mise en gestion durable de la forêt française privée', author:[{family:'Vinçon',given:'Philippe'},{family:'Hubert',given:'Claire'}], publisher:'Conseil général de l’alimentation, de l’agriculture et des espaces ruraux', number:'23052', genre:'Rapport', 'publisher-place':'Paris', issued:{'date-parts':[[2024,3]]}},
 b: {id:'b', type:'report', title:'Transition(s) 2050', author:[{literal:'Agence de la transition écologique'}], publisher:'Agence de la transition écologique', issued:{'date-parts':[[2021]]}},
 c: {id:'c', type:'report', title:'Les comptes de l’environnement', author:[{literal:'Service des données et études statistiques'}], publisher:'Ministère de la Transition écologique', number:'45', 'collection-title':'Thema', issued:{'date-parts':[[2022,5]]}},
 d: {id:'d', type:'report', title:'Rapport thématique Sobriété', author:[{family:'Pommeret',given:'Aude'}], publisher:'France Stratégie', issued:{'date-parts':[[2023]]}},
 e: {id:'e', type:'article-newspaper', title:'La sobriété, angle mort', author:[{family:'Dupont',given:'Marie'}], 'container-title':'Le Monde', issued:{'date-parts':[[2024,3,12]]}, URL:'https://www.lemonde.fr/x'},
 f: {id:'f', type:'report', title:'Transition(s) 2050', author:[{literal:'Agence de la transition écologique'}], issued:{'date-parts':[[2021]]}},
};
const sys = { retrieveLocale: l => fs.readFileSync(__dirname+`/locales-${l==='fr-FR'?'fr-FR':'en-US'}.xml`,'utf8'), retrieveItem: id => items[id] };
const lang = process.argv[2]||'en-US';
const p = new CSL.Engine(sys, style, lang);
p.updateItems(Object.keys(items));
console.log(p.makeBibliography()[1].join('').replace(/<[^>]+>/g,''));
for (const id of Object.keys(items)) console.log(id, p.makeCitationCluster([{id}]));
