# FinMonitor CSV Import Format

## Transactions CSV
Required header columns:
```
date,description,amount,category,type,payment_method
```
- Maximum rows per import: `10,000`
- Maximum file size: `5 MB`

## Budgets CSV
Required header columns:
```
year,month,category,amount
```
- Maximum rows per import: `10,000`
- Maximum file size: `5 MB`
