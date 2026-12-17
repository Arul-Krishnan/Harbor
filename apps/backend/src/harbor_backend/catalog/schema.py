"""Catalog schema. Model names live in JSON, not in this module."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl


class BenchmarkNote(BaseModel):
    name: str
    score: str
    harness: str
    source: str
    published: str | None = None


class Quantization(BaseModel):
    name: str
    estimated_vram_bytes: int = Field(alias="estimatedVramBytes", ge=0)
    estimated_ram_bytes: int = Field(alias="estimatedRamBytes", ge=0)
    engines: list[str]

    model_config = ConfigDict(populate_by_name=True)


class LicenseRecord(BaseModel):
    spdx: str | None
    osi: bool
    classification: Literal[
        "osi-permissive",
        "osi-copyleft",
        "open-weight-restricted",
        "source-available",
        "proprietary",
        "unverified",
    ]
    commercial_use: Literal["allowed", "restricted", "disallowed", "unverified"] = Field(
        alias="commercialUse"
    )
    verified_from: HttpUrl = Field(alias="verifiedFrom")
    verified_on: str = Field(alias="verifiedOn", pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: str

    model_config = ConfigDict(populate_by_name=True)


class ModelArtifact(BaseModel):
    quantization: str
    url: str
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size_bytes: int = Field(alias="sizeBytes", ge=0)

    model_config = ConfigDict(populate_by_name=True)


class CatalogModel(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,80}$")
    display_name: str = Field(alias="displayName")
    family: str
    checkpoint: str
    categories: list[Literal["coding", "reasoning", "lightweight", "embedding", "vision"]]
    hardware_tiers: list[Literal["low", "mid", "high"]] = Field(alias="hardwareTiers")
    parameter_count: int = Field(alias="parameterCount", gt=0)
    active_parameter_count: int | None = Field(alias="activeParameterCount", default=None)
    context_length: int = Field(alias="contextLength", gt=0)
    quantizations: list[Quantization]
    engines: list[Literal["ollama", "llama.cpp", "vllm", "transformers"]]
    license: LicenseRecord
    benchmarks: list[BenchmarkNote]
    why_selected: str = Field(alias="whySelected")
    ollama_tag: str | None = Field(default=None, alias="ollamaTag")
    artifacts: list[ModelArtifact] = []

    model_config = ConfigDict(populate_by_name=True)


class ModelRecommendation(BaseModel):
    low: str | None
    mid: str | None
    high: str | None


class MemoryProfile(BaseModel):
    memory_budget_bytes: int = Field(alias="memoryBudgetBytes", gt=0)
    reserved_runtime_bytes: int = Field(alias="reservedRuntimeBytes", ge=0)
    max_resident_large_models: int = Field(alias="maxResidentLargeModels", ge=1)
    large_model_threshold_bytes: int = Field(alias="largeModelThresholdBytes", gt=0)
    sequential_loading: Literal[True] = Field(alias="sequentialLoading")
    default_quantization: str = Field(alias="defaultQuantization")
    startup_resident: list[str] = Field(alias="startupResident")
    allowed_co_resident: list[str] = Field(alias="allowedCoResident")
    vision_status: Literal["unavailable", "available"] = Field(alias="visionStatus")
    vision_message: str = Field(alias="visionMessage", min_length=1)
    embedding_quantization: str = Field(alias="embeddingQuantization")
    embedding_message: str = Field(alias="embeddingMessage", min_length=1)

    model_config = ConfigDict(populate_by_name=True)


class ModelCatalogFile(BaseModel):
    policy: Literal["osi-permissive"]
    default_profile: Literal["low", "mid", "high"] = Field(alias="defaultProfile")
    profiles: dict[str, MemoryProfile]
    models: list[CatalogModel]
    recommendations: dict[str, ModelRecommendation]


class ScannerRecord(BaseModel):
    id: str
    display_name: str = Field(alias="displayName")
    kind: Literal["sast", "secrets", "dependencies", "lint"]
    default_enabled: bool = Field(alias="defaultEnabled")
    license: LicenseRecord
    invocation: str
    notes: str

    model_config = ConfigDict(populate_by_name=True)


class ScannerCatalogFile(BaseModel):
    policy: Literal["osi-including-copyleft"]
    scanners: list[ScannerRecord]
