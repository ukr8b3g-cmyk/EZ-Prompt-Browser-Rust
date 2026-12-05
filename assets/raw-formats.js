'use strict';
const rawExtensions=['dng','cr2','nef','nrw','arw','sr2','pef','orf','rw2','rwl','srw','3fr','erf','kdc','dcr','mos','iiq','raf'];
const rawPattern=new RegExp('\\.('+rawExtensions.join('|')+')$','i');
if(typeof module!=='undefined')module.exports={rawExtensions,rawPattern};
