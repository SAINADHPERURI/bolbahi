"""
Pydantic request/response models for the Bolbahi API.

These validate incoming JSON and document the API shape in /docs.
Bad input is rejected by FastAPI with a clean 422 (never a 500).
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class ParseRequest(BaseModel):
    text: str = Field(..., description="The raw voice/text utterance")


class EntryRequest(BaseModel):
    customer: str = Field(..., min_length=1)
    amount: int = Field(..., description="Rupee amount (positive integer)")
    type: Literal["credit", "payment"]
    item: Optional[str] = None
    quantity: Optional[str] = None
    raw_text: Optional[str] = None


class QueryRequest(BaseModel):
    text: str = Field(..., description="A balance question, e.g. 'Ramu ka baaki?'")