
import fs from 'fs';

// simple script to parse PNG without libs is hard, let's just log base64 and see
const buf = fs.readFileSync('debug2.png');
console.log('debug2.png size:', buf.length);
