"""设备档案路由（含设备上下文）。"""
from typing import List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db
from app.models import Equipment, User
from app.services import equipment_status

router = APIRouter(prefix="/equipment", tags=["equipment"])


class EquipmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    device_type: Optional[str] = None
    manufacturer: Optional[str] = None
    model: Optional[str] = None
    location: Optional[str] = None
    spec: Optional[str] = None
    supported_alarms: List[dict] = []
    allowed_params: List[str] = []


def _to_out(e: Equipment) -> EquipmentOut:
    return EquipmentOut(
        id=e.id, code=e.code, name=e.name, device_type=e.device_type,
        manufacturer=e.manufacturer, model=e.model, location=e.location,
        spec=e.spec,
        supported_alarms=e.supported_alarm_list,
        allowed_params=e.allowed_param_list,
    )


@router.get("", response_model=list[EquipmentOut])
def list_equipment(db: Session = Depends(get_db)):
    return [_to_out(e) for e in db.query(Equipment).order_by(Equipment.id).all()]


@router.get("/overview")
def equipment_overview(db: Session = Depends(get_db)):
    return equipment_status.get_overview(db)


@router.get("/{equipment_id}/status")
def get_equipment_status(equipment_id: int, db: Session = Depends(get_db)):
    return equipment_status.get_equipment_status(db, equipment_id)


@router.post("/{equipment_id}/warning-to-alarm", status_code=201)
def warning_to_alarm(
    equipment_id: int, db: Session = Depends(get_db),
    actor: User = Depends(get_current_user),
):
    alarm = equipment_status.promote_warning_to_alarm(db, equipment_id, actor)
    return {
        "alarm_id": alarm.id, "equipment_id": alarm.equipment_id,
        "alarm_code": alarm.alarm_code, "alarm_name": alarm.alarm_name,
        "severity": alarm.severity, "status": alarm.status,
    }
