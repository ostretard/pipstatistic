(function(){
'use strict';
var prog=document.getElementById('prog');
var links=Array.prototype.slice.call(document.querySelectorAll('[data-toc]'));
var sections=links.map(function(a){return document.getElementById(a.getAttribute('data-toc'));}).filter(Boolean);
var docH=1,lastY=-1,ticking=false;

function measure(){docH=Math.max(1,document.documentElement.scrollHeight-window.innerHeight);}
function frame(){
  ticking=false;
  var y=window.pageYOffset;
  if(y===lastY)return;
  lastY=y;
  if(prog)prog.style.transform='scaleX('+Math.min(1,y/docH)+')';
}
function onScroll(){if(!ticking){ticking=true;requestAnimationFrame(frame);}}
window.addEventListener('scroll',onScroll,{passive:true});
window.addEventListener('resize',function(){measure();lastY=-1;onScroll();},{passive:true});
window.addEventListener('load',function(){measure();lastY=-1;onScroll();});
measure();onScroll();

if(sections.length&&'IntersectionObserver' in window){
  var visible={};
  var io=new IntersectionObserver(function(entries){
    entries.forEach(function(e){visible[e.target.id]=e.isIntersecting?e.intersectionRatio:0;});
    var best=null,bestV=0;
    sections.forEach(function(s){
      var v=visible[s.id]||0;
      if(v>bestV){bestV=v;best=s.id;}
    });
    if(!best){
      var y=window.pageYOffset+120;
      for(var i=sections.length-1;i>=0;i--){
        if(sections[i].offsetTop<=y){best=sections[i].id;break;}
      }
    }
    links.forEach(function(a){a.classList.toggle('on',a.getAttribute('data-toc')===best);});
  },{rootMargin:'-72px 0px -55% 0px',threshold:[0,.15,.4,.75,1]});
  sections.forEach(function(s){io.observe(s);});
}

var pb=document.getElementById('printBtn');
if(pb)pb.addEventListener('click',function(){window.print();});
})();
