import {sequence} from '../../runtime/kiln-motion.js';
export const ring=sequence({lever:[
  [0,.12],[.35,.12],[.54,.035],[1.03,1,'accelerate','chime'],
  [1.15,.88,'settle'],[1.32,.955],[1.53,.93],[2,.93],
  [2.76,.075,'smooth','latch'],[2.91,.14],[3.2,.12],[4,.12]
]});
