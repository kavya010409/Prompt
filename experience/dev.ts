import 'dotenv/config';
import app from './api';
import express from 'express';
import {resolve} from 'node:path';
app.use(express.static('dist'));
app.get('/deal/:id',(_req,res)=>res.sendFile(resolve('dist/index.html')));
app.listen(Number(process.env.EXPERIENCE_PORT||8083),'127.0.0.1',()=>console.log('ShopSense experience: http://localhost:8083'));
