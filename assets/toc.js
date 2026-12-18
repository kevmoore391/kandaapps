// Highlight the section currently in view in a legal page's contents list.
(function(){
  var links=[].slice.call(document.querySelectorAll('.toc a')),
      heads=links.map(function(a){return document.querySelector(a.getAttribute('href'))});
  if(!('IntersectionObserver' in window))return;
  var io=new IntersectionObserver(function(es){
    es.forEach(function(e){
      if(!e.isIntersecting)return;
      var i=heads.indexOf(e.target);
      links.forEach(function(l,n){l.classList.toggle('active',n===i)});
    });
  },{rootMargin:'-80px 0px -70% 0px'});
  heads.forEach(function(h){if(h)io.observe(h)});
})();
