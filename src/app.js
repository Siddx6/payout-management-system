const express = require('express');
const app = express();

app.use(express.json());

const saleRoutes = require('./routes/saleRoutes');
const withdrawalRoutes = require('./routes/withdrawalRoutes');
const userRoutes = require('./routes/userRoutes');

app.use('/api/sales', saleRoutes);
app.use('/api/withdrawals', withdrawalRoutes);
app.use('/api/users', userRoutes);

app.get('/', (req, res) => {
  res.json({ status: 'Payout Management System API running' });
});

// Basic 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Basic error handler (catches anything thrown outside try/catch in controllers)
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;