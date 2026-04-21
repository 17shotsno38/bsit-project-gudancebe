import 'dotenv/config';
import mysql from 'mysql2/promise';
import crypto from 'crypto';

const pool = mysql.createPool({
  host:     process.env.DB_HOST     || 'localhost',
  user:     process.env.DB_USER     || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || 'guidance_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: 10000
});

// Verify connection on startup
pool.getConnection()
  .then(conn => {
    console.log(`✅ MySQL connected to ${process.env.DB_NAME || 'guidance_db'}`);
    conn.release();
  })
  .catch(err => {
    console.error('❌ MySQL connection failed:', err.message);
    console.error('   Make sure MySQL is running and the .env credentials are correct.');
  });

export const generateId = () => crypto.randomUUID();

export default pool;
