"""Resolve the out-of-the-box hardware profile.

On the low profile only one large model is resident. A small co-resident model
is allowed when the weights plus the runtime reserve still fit the budget.
"""

from dataclasses import dataclass

from harbor_backend.catalog.schema import (
    CatalogModel,
    MemoryProfile,
    ModelCatalogFile,
    Quantization,
)


@dataclass(frozen=True)
class Assignment:
    model_id: str | None
    quantization: str | None
    weight_bytes: int | None
    message: str | None


def quant_for(model: CatalogModel, preferred: str) -> Quantization:
    for item in model.quantizations:
        if item.name == preferred:
            return item
    if not model.quantizations:
        raise ValueError(f"{model.id} has no quantization.")
    return model.quantizations[0]


def weights_fit(profile: MemoryProfile, weight_bytes: list[int]) -> bool:
    return profile.reserved_runtime_bytes + sum(weight_bytes) <= profile.memory_budget_bytes


def resolve_profile(catalog: ModelCatalogFile, profile_name: str) -> dict[str, Assignment]:
    if profile_name not in {"low", "mid", "high"}:
        raise ValueError(f"Unknown hardware profile: {profile_name}")
    by_id = {model.id: model for model in catalog.models}
    memory = catalog.profiles.get(profile_name)
    preferred = memory.default_quantization if memory else "Q4_K_M"
    assignments: dict[str, Assignment] = {}
    for role, choice in catalog.recommendations.items():
        model_id = getattr(choice, profile_name)
        if model_id is None:
            message = "No model is assigned."
            if memory is not None and role == "vision":
                message = memory.vision_message
            assignments[role] = Assignment(None, None, None, message)
            continue
        model = by_id[model_id]
        quant_name = preferred
        if memory and "embedding" in model.categories and role == "embedding":
            quant_name = memory.embedding_quantization
        quant = quant_for(model, quant_name)
        message = None
        if memory and role == "embedding":
            message = memory.embedding_message
        assignments[role] = Assignment(model.id, quant.name, quant.estimated_vram_bytes, message)
    return assignments


def startup_is_valid(catalog: ModelCatalogFile, profile_name: str) -> None:
    profile = catalog.profiles[profile_name]
    by_id = {model.id: model for model in catalog.models}
    startup_weights: list[int] = []
    large = 0
    for model_id in profile.startup_resident:
        quant = quant_for(by_id[model_id], profile.default_quantization)
        startup_weights.append(quant.estimated_vram_bytes)
        if quant.estimated_vram_bytes >= profile.large_model_threshold_bytes:
            large += 1
    for model_id in profile.allowed_co_resident:
        quant = quant_for(by_id[model_id], profile.default_quantization)
        if quant.estimated_vram_bytes >= profile.large_model_threshold_bytes:
            raise ValueError(f"{model_id} is too large to stay loaded beside the startup model.")
        startup_weights.append(quant.estimated_vram_bytes)
    if large > profile.max_resident_large_models:
        raise ValueError("The startup set loads more than one large model.")
    if not weights_fit(profile, startup_weights):
        raise ValueError("The startup set exceeds the memory budget.")


def must_swap(catalog: ModelCatalogFile, profile_name: str, model_id: str) -> bool:
    """True when this model cannot be loaded beside the startup large model."""
    profile = catalog.profiles[profile_name]
    if model_id in profile.startup_resident or model_id in profile.allowed_co_resident:
        return False
    by_id = {model.id: model for model in catalog.models}
    model = by_id[model_id]
    preferred = (
        profile.embedding_quantization
        if "embedding" in model.categories
        else profile.default_quantization
    )
    incoming = quant_for(model, preferred).estimated_vram_bytes
    if incoming < profile.large_model_threshold_bytes:
        return False
    startup = [
        quant_for(by_id[item], profile.default_quantization).estimated_vram_bytes
        for item in profile.startup_resident
        if quant_for(by_id[item], profile.default_quantization).estimated_vram_bytes
        >= profile.large_model_threshold_bytes
    ]
    return not weights_fit(profile, [*startup, incoming])
