// Kinematic preview, metres, seconds and degrees. +Z forward, +X left.
// Positive steer turns left. Integrate distance externally for changing speed.
export function drivePose(axles,{speed=0,time=0,steer=0,grip=1,rollPerG=3,braking=0,overrides={}}={}) {
  if (axles?.length!==2 || !axles.every(a=>a.r>0 && a.x>0 && [a.x,a.y,a.z,a.r].every(Number.isFinite)))
    throw Error('drivePose requires front and rear axle dimensions');
  const [front,rear]=axles, base=front.z-rear.z;
  if (!(base>0) || ![speed,time,steer,grip,rollPerG,braking].every(Number.isFinite) || grip<0 || Math.abs(steer)>=89)
    throw Error('Invalid driving input');
  const curvature=Math.tan(steer*Math.PI/180)/base;
  const g=Math.max(-grip,Math.min(grip,speed*speed*curvature/9.81));
  const wheels={};
  for (const a of axles) for (const side of [1,-1]) {
    const name='wheel_'+(a===front?'front':'rear')+(side>0?'_left':'_right');
    const track=1-side*a.x*curvature, turn=a===front?base*curvature:0;
    if(track<=0) throw Error('Turn centre inside wheel track');
    wheels[name]={pivot:[side*a.x,a.y,a.z],yaw:Math.atan2(turn,track)*180/Math.PI,
      spin:speed*time*Math.hypot(track,turn)/a.r*180/Math.PI,...overrides[name]};
  }
  return {roll:rollPerG*g,pitch:2*braking,lateralG:g,wheels};
}
