from datetime import datetime, timedelta
import pandas as pd
import pytest

from app.data_validation import BULK_ORDER_CAP, validate_retail_dataframe


def test_validate_retail_dataframe_filters_cancellations_and_invalid_rows():
    base = datetime(2010, 1, 1, 10, 0)
    df = pd.DataFrame(
        [
            {
                "Invoice": "489434",
                "StockCode": "85048",
                "Description": "15CM CHRISTMAS GLASS BALL 20 LIGHTS",
                "Quantity": 12,
                "InvoiceDate": base,
                "Price": 6.95,
                "Customer ID": 13085.0,
                "Country": "United Kingdom",
            },
            {
                "Invoice": "C489449",
                "StockCode": "85048",
                "Description": "CANCELLED",
                "Quantity": -12,
                "InvoiceDate": base + timedelta(hours=1),
                "Price": 6.95,
                "Customer ID": 13085.0,
                "Country": "United Kingdom",
            },
            {
                "Invoice": "489435",
                "StockCode": "22087",
                "Description": "PAPER BUNTING",
                "Quantity": 0,
                "InvoiceDate": base + timedelta(days=1),
                "Price": 2.95,
                "Customer ID": 13086.0,
                "Country": "United Kingdom",
            },
            {
                "Invoice": "489436",
                "StockCode": "22087",
                "Description": "PAPER BUNTING",
                "Quantity": 10,
                "InvoiceDate": base + timedelta(days=2),
                "Price": 2.95,
                "Customer ID": 13086.0,
                "Country": "United Kingdom",
            },
        ]
    )

    cleaned, report = validate_retail_dataframe(df)
    assert len(cleaned) == 2
    assert report["dropped_cancellations"] == 1
    assert report["dropped_non_positive"] == 1
    assert cleaned["Quantity"].min() > 0


def test_validate_retail_dataframe_flags_and_caps_bulk_outliers():
    base = datetime(2010, 1, 1, 10, 0)
    df = pd.DataFrame(
        [
            {
                "Invoice": "489434",
                "StockCode": "85048",
                "Description": "NORMAL",
                "Quantity": 20,
                "InvoiceDate": base,
                "Price": 5.0,
            },
            {
                "Invoice": "489435",
                "StockCode": "85048",
                "Description": "BULK PALLET",
                "Quantity": 5000,
                "InvoiceDate": base + timedelta(days=1),
                "Price": 5.0,
            },
        ]
    )

    cleaned, report = validate_retail_dataframe(df, cap_bulk_orders=True)
    assert report["bulk_orders_flagged"] == 1
    assert report["bulk_orders_capped"] == 1
    assert cleaned["is_bulk_order"].tolist() == [False, True]
    assert cleaned["Quantity"].max() == BULK_ORDER_CAP


def test_validate_retail_dataframe_rejects_missing_columns():
    df = pd.DataFrame([{"StockCode": "A", "Quantity": 5}])
    with pytest.raises(ValueError, match="Missing required columns"):
        validate_retail_dataframe(df)
